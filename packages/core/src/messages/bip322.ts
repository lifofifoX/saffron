import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js'
import { concatBytes } from '@noble/hashes/utils.js'
import { base64 } from '@scure/base'
import { OutScript, RawTx, RawWitness, Script, SigHash, Transaction } from '@scure/btc-signer'
import { equalBytes, hash160, sha256x2, taprootTweakPrivKey } from '@scure/btc-signer/utils.js'
import { parseAddress } from '../addresses/parse'
import { scriptOutput } from '../addresses/script-output'
import type { BitcoinNetwork } from '../networks'
import { schnorrSignatureLength, taprootSighashType } from '../transactions/sighash'

export type Bip322SigningRequest = {
  message: string
  address: string
  privateKey: Uint8Array
  network: BitcoinNetwork
}

export type Bip322VerificationRequest = {
  message: string
  address: string
  signature: string
  network: BitcoinNetwork
}

type SignableAddress = { scriptPubKey: Uint8Array; outputType: 'p2tr' | 'p2wpkh' }

export const bip322AddressTypesMessage =
  'Saffron signs and checks BIP322 messages for Taproot and native SegWit (P2WPKH) addresses only.'
export const bip322SimpleOnlyMessage = 'Saffron checks BIP322 simple signatures only.'

const messageTag = 'BIP0322-signed-message'
const simplePrefix = 'smp'
const otherPrefixes = ['ful', 'pof'] // full and proof-of-funds signatures
const compressedKeyLength = 33

// BIP322's simple signature: the witness that spends to_spend's output in to_sign, base64 after
// the variant's prefix. Taproot signs on the key path, its key tweaked with no script tree.
export function signBip322Simple(request: Bip322SigningRequest): string {
  return simplePrefix + signBip322Witness(request)
}

// The witness alone, as base64: the form sites check.
export function signBip322Witness({
  message,
  address,
  privateKey,
  network,
}: Bip322SigningRequest): string {
  const { scriptPubKey, outputType } = signableAddress(address, network)
  const publicKey = secp256k1.getPublicKey(privateKey, true)

  if (!equalBytes(scriptOutput(publicKey, outputType, network).script, scriptPubKey)) {
    throw new Error('This private key does not sign for this address')
  }

  const toSign = toSignTransaction(message, scriptPubKey)
  const witness =
    outputType === 'p2tr'
      ? [taprootSignature(toSign, scriptPubKey, privateKey)]
      : [segwitSignature(toSign, scriptPubKey, privateKey), publicKey]

  return base64.encode(RawWitness.encode(witness))
}

export function verifyBip322Simple({
  message,
  address,
  signature,
  network,
}: Bip322VerificationRequest): boolean {
  const { scriptPubKey, outputType } = signableAddress(address, network)
  const witness = decodedWitness(signature)

  if (!witness) return false

  const toSign = toSignTransaction(message, scriptPubKey)

  if (outputType === 'p2tr') return verifiesTaproot(toSign, scriptPubKey, witness)

  return verifiesSegwit(toSign, scriptPubKey, witness)
}

export function bip322MessageHash(message: string): Uint8Array {
  return schnorr.utils.taggedHash(messageTag, new TextEncoder().encode(message))
}

// to_spend pays the address from an input that commits to the message. It can't be mined, so
// nothing that spends it can be either.
export function toSpendTransaction(message: string, scriptPubKey: Uint8Array): Uint8Array {
  return RawTx.encode({
    version: 0,
    segwitFlag: false,
    inputs: [
      {
        txid: new Uint8Array(32),
        index: 0xffffffff,
        finalScriptSig: Script.encode(['OP_0', bip322MessageHash(message)]),
        sequence: 0,
      },
    ],
    outputs: [{ amount: 0n, script: scriptPubKey }],
    witnesses: undefined,
    lockTime: 0,
  })
}

// to_sign spends the only output of to_spend and pays nothing to OP_RETURN.
export function toSignTransaction(message: string, scriptPubKey: Uint8Array): Transaction {
  const toSpend = toSpendTransaction(message, scriptPubKey)
  const toSign = new Transaction({ version: 0, lockTime: 0, allowUnknownOutputs: true })

  toSign.addInput({ txid: sha256x2(toSpend).reverse(), index: 0, sequence: 0 })
  toSign.addOutput({ script: Script.encode(['RETURN']), amount: 0n })

  return toSign
}

export function signsBip322(address: string, network: BitcoinNetwork): boolean {
  const { outputType } = parseAddress(address, network)

  return outputType === 'p2tr' || outputType === 'p2wpkh'
}

function signableAddress(address: string, network: BitcoinNetwork): SignableAddress {
  const { scriptPubKey, outputType } = parseAddress(address, network)

  if (outputType !== 'p2tr' && outputType !== 'p2wpkh') throw new Error(bip322AddressTypesMessage)

  return { scriptPubKey, outputType }
}

function segwitSignature(
  toSign: Transaction,
  scriptPubKey: Uint8Array,
  privateKey: Uint8Array,
): Uint8Array {
  const sighash = toSign.preimageWitnessV0(0, segwitScriptCode(scriptPubKey), SigHash.ALL, 0n)

  return concatBytes(
    secp256k1.sign(sighash, privateKey, { prehash: false, format: 'der' }),
    Uint8Array.of(SigHash.ALL),
  )
}

function taprootSignature(
  toSign: Transaction,
  scriptPubKey: Uint8Array,
  privateKey: Uint8Array,
): Uint8Array {
  const sighash = toSign.preimageWitnessV1(0, [scriptPubKey], SigHash.DEFAULT, [0n])
  const tweaked = taprootTweakPrivKey(privateKey)

  try {
    return schnorr.sign(sighash, tweaked)
  } finally {
    tweaked.fill(0)
  }
}

// BIP143's script code for a P2WPKH output: the P2PKH script of the key hash it pays.
function segwitScriptCode(scriptPubKey: Uint8Array): Uint8Array {
  const decoded = OutScript.decode(scriptPubKey)

  if (decoded.type !== 'wpkh') throw new Error('Expected a P2WPKH script')

  return OutScript.encode({ type: 'pkh', hash: decoded.hash })
}

// Signatures made before BIP322 added the variant's prefix carry none, and the BIP lets a verifier
// read those as simple ones.
function decodedWitness(signature: string): Uint8Array[] | undefined {
  const prefix = signature.slice(0, simplePrefix.length)

  if (otherPrefixes.includes(prefix)) throw new Error(bip322SimpleOnlyMessage)

  const encoded = prefix === simplePrefix ? signature.slice(simplePrefix.length) : signature

  try {
    return RawWitness.decode(base64.decode(encoded))
  } catch {
    return undefined
  }
}

// The signature, strict DER with SIGHASH_ALL, then the compressed key the address pays.
function verifiesSegwit(
  toSign: Transaction,
  scriptPubKey: Uint8Array,
  witness: Uint8Array[],
): boolean {
  const [signature, publicKey] = witness

  if (witness.length !== 2 || !signature || !publicKey) return false
  if (publicKey.length !== compressedKeyLength || signature.at(-1) !== SigHash.ALL) return false
  if (publicKey[0] !== 0x02 && publicKey[0] !== 0x03) return false
  if (!equalBytes(hash160(publicKey), scriptPubKey.subarray(2))) return false

  const sighash = toSign.preimageWitnessV0(0, segwitScriptCode(scriptPubKey), SigHash.ALL, 0n)

  return secp256k1.verify(signature.subarray(0, -1), sighash, publicKey, {
    prehash: false,
    format: 'der',
  })
}

// The key path's signature alone, by the output key: 64 bytes with SIGHASH_DEFAULT, or 65 ending
// in SIGHASH_ALL, the only other sighash BIP322 allows.
function verifiesTaproot(
  toSign: Transaction,
  scriptPubKey: Uint8Array,
  witness: Uint8Array[],
): boolean {
  const [signature] = witness

  if (witness.length !== 1 || !signature) return false

  const sighashType = taprootSighashType(signature)

  if (sighashType === undefined) return false

  const sighash = toSign.preimageWitnessV1(0, [scriptPubKey], sighashType, [0n])

  return schnorr.verify(
    signature.subarray(0, schnorrSignatureLength),
    sighash,
    scriptPubKey.subarray(2),
  )
}
