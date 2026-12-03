import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base64 } from '@scure/base'
import { HDKey } from '@scure/bip32'
import { OutScript, Script, SigHash, Transaction } from '@scure/btc-signer'
import { tapLeafHash } from '@scure/btc-signer/payment.js'
import type { TransactionInput } from '@scure/btc-signer/psbt.js'
import { equalBytes, sha256x2, taprootTweakPubkey } from '@scure/btc-signer/utils.js'
import type { BitcoinNetwork } from '../networks'
import { schnorrSignatureLength, taprootSighashType } from '../transactions/sighash'
import { toSpendTransaction } from './bip322'
import { type MemberStatement, memberStatement } from './member-proof'

// A member whose wallet signs only PSBTs proves a slot's key with one. It spends BIP322's to_spend,
// a coin that can't exist, whose input commits to the member statement and whose output pays the
// wallet's first receive address, and sends nothing to OP_RETURN. The member's wallet signs it as
// any spend of its own, with the key at receive index 0, a child of the slot's key that only its
// holder can sign with, and the signature can't spend anything real. The proof keeps only what
// checks it: the coin, the script or leaf the key signs in, and that one signature.

export type ProofSpend = {
  scriptPubKey: Uint8Array // the wallet's first receive address
  lockTime: number // the spend path's, which the wallet's engine checks
  sequence: number
}

export const maximumSlotProofLength = 16_384
export const noSlotProofMessage =
  "This PSBT has no signature by the slot's key over this wallet's statement."

const proofOptions = { allowUnknownInputs: true, allowUnknownOutputs: true }

type ProvingFields = Partial<
  Pick<
    TransactionInput,
    | 'witnessUtxo'
    | 'witnessScript'
    | 'partialSig'
    | 'tapInternalKey'
    | 'tapMerkleRoot'
    | 'tapKeySig'
    | 'tapLeafScript'
    | 'tapScriptSig'
  >
>

type Proving = { txid: Uint8Array; sequence: number; fields: ProvingFields }

// The PSBT for the member's wallet, before the wallet's engine adds its keys and scripts. It
// carries to_spend whole, which signers of SegWit v0 coins check the amount against.
export function slotProofRequest(statement: MemberStatement, spend: ProofSpend): string {
  const toSpend = toSpendTransaction(memberStatement(statement), spend.scriptPubKey)
  const transaction = new Transaction({ lockTime: spend.lockTime, ...proofOptions })

  transaction.addInput({
    txid: sha256x2(toSpend).reverse(),
    index: 0,
    sequence: spend.sequence,
    witnessUtxo: { script: spend.scriptPubKey, amount: 0n },
    nonWitnessUtxo: toSpend,
  })
  transaction.addOutput({ script: Script.encode(['RETURN']), amount: 0n })

  return base64.encode(transaction.toPSBT())
}

// The proof to post from the PSBT the member's wallet signed: the same transaction with the one
// signature by the slot's key, and what checks it.
export function slotProofOf(
  signedPsbt: string,
  statement: MemberStatement,
  extendedKey: string,
  network: BitcoinNetwork,
): string {
  const transaction = Transaction.fromPSBT(base64.decode(signedPsbt), proofOptions)
  const proving = provingInput(transaction, statement, extendedKey, network)

  if (!proving) throw new Error(noSlotProofMessage)

  const proof = new Transaction({ lockTime: transaction.lockTime, ...proofOptions })

  // The signature covers the output, so it goes in first.
  proof.addOutput({ script: Script.encode(['RETURN']), amount: 0n })
  proof.addInput({ txid: proving.txid, index: 0, sequence: proving.sequence, ...proving.fields })

  return base64.encode(proof.toPSBT())
}

// Whether the proof holds a signature by the slot's key over the statement. Anything else,
// however malformed, doesn't prove it.
export function verifySlotProof(
  statement: MemberStatement,
  proof: string,
  extendedKey: string,
  network: BitcoinNetwork,
): boolean {
  try {
    const transaction = Transaction.fromPSBT(base64.decode(proof), proofOptions)

    return provingInput(transaction, statement, extendedKey, network) !== null
  } catch {
    return false
  }
}

function provingInput(
  transaction: Transaction,
  statement: MemberStatement,
  extendedKey: string,
  network: BitcoinNetwork,
): Proving | null {
  if (transaction.version !== 2) return null
  if (transaction.inputsLength !== 1 || transaction.outputsLength !== 1) return null

  const input = transaction.getInput(0)
  const output = transaction.getOutput(0)
  const { txid, index, sequence, witnessUtxo } = input

  if (witnessUtxo?.amount !== 0n) return null
  if (!txid || index !== 0 || sequence === undefined) return null
  if (output.amount !== 0n || !output.script) return null
  if (!equalBytes(output.script, Script.encode(['RETURN']))) return null

  const toSpend = toSpendTransaction(memberStatement(statement), witnessUtxo.script)

  if (!equalBytes(txid, sha256x2(toSpend).reverse())) return null

  const key = HDKey.fromExtendedKey(extendedKey, network.extendedKeyVersions)
    .deriveChild(0)
    .deriveChild(0).publicKey

  if (!key) return null

  const outputType = OutScript.decode(witnessUtxo.script).type
  const fields =
    outputType === 'wsh'
      ? segwitProof(transaction, input, key)
      : outputType === 'tr'
        ? (keyPathProof(transaction, input, key) ?? leafProof(transaction, input, key))
        : null

  return fields ? { txid, sequence, fields } : null
}

// SegWit v0: the key's signature, strict DER with SIGHASH_ALL, over BIP143's hash of the script.
function segwitProof(
  transaction: Transaction,
  input: TransactionInput,
  key: Uint8Array,
): ProvingFields | null {
  const { witnessUtxo, witnessScript } = input

  if (!witnessUtxo || !witnessScript) return null
  if (
    !equalBytes(OutScript.encode({ type: 'wsh', hash: sha256(witnessScript) }), witnessUtxo.script)
  ) {
    return null
  }

  const signature = input.partialSig?.find(([publicKey]) => equalBytes(publicKey, key))?.[1]

  if (!signature || signature.at(-1) !== SigHash.ALL) return null

  const sighash = transaction.preimageWitnessV0(0, witnessScript, SigHash.ALL, 0n)
  const verifies = secp256k1.verify(signature.subarray(0, -1), sighash, key, {
    prehash: false,
    format: 'der',
  })

  return verifies ? { witnessUtxo, witnessScript, partialSig: [[key, signature]] } : null
}

// Taproot's key path, when the slot's key is the internal key: the output key's signature, the
// output key being the slot's tweaked by the proof's script tree.
function keyPathProof(
  transaction: Transaction,
  input: TransactionInput,
  key: Uint8Array,
): ProvingFields | null {
  const { witnessUtxo, tapInternalKey, tapMerkleRoot, tapKeySig } = input
  const xOnly = key.subarray(1)

  if (!witnessUtxo || !tapKeySig || !tapInternalKey || !equalBytes(tapInternalKey, xOnly)) {
    return null
  }

  const [outputKey] = taprootTweakPubkey(xOnly, tapMerkleRoot ?? new Uint8Array())

  if (!equalBytes(witnessUtxo.script, OutScript.encode({ type: 'tr', pubkey: outputKey }))) {
    return null
  }

  const sighashType = taprootSighashType(tapKeySig)

  if (sighashType === undefined) return null

  const sighash = transaction.preimageWitnessV1(0, [witnessUtxo.script], sighashType, [0n])

  if (!schnorr.verify(tapKeySig.subarray(0, schnorrSignatureLength), sighash, outputKey)) {
    return null
  }

  return {
    witnessUtxo,
    tapInternalKey,
    tapKeySig,
    ...(tapMerkleRoot ? { tapMerkleRoot } : {}),
  }
}

// A Taproot leaf with the slot's key: its signature over the hash that commits to that leaf.
function leafProof(
  transaction: Transaction,
  input: TransactionInput,
  key: Uint8Array,
): ProvingFields | null {
  const { witnessUtxo } = input
  const xOnly = key.subarray(1)

  if (!witnessUtxo) return null

  for (const [signer, signature] of input.tapScriptSig ?? []) {
    if (!equalBytes(signer.pubKey, xOnly)) continue

    const leaf = input.tapLeafScript?.find(([, scriptAndVersion]) =>
      equalBytes(leafHashOf(scriptAndVersion), signer.leafHash),
    )
    const sighashType = taprootSighashType(signature)

    if (!leaf || sighashType === undefined) continue

    const [, scriptAndVersion] = leaf
    const sighash = transaction.preimageWitnessV1(
      0,
      [witnessUtxo.script],
      sighashType,
      [0n],
      undefined,
      scriptAndVersion.subarray(0, -1),
      scriptAndVersion.at(-1),
    )

    if (schnorr.verify(signature.subarray(0, schnorrSignatureLength), sighash, xOnly)) {
      return { witnessUtxo, tapLeafScript: [leaf], tapScriptSig: [[signer, signature]] }
    }
  }

  return null
}

function leafHashOf(scriptAndVersion: Uint8Array): Uint8Array {
  return tapLeafHash(scriptAndVersion.subarray(0, -1), scriptAndVersion.at(-1))
}
