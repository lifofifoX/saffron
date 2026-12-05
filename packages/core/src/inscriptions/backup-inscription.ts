import { schnorr } from '@noble/curves/secp256k1.js'
import { hex } from '@scure/base'
import {
  p2tr,
  SigHash,
  TAPROOT_UNSPENDABLE_KEY,
  TaprootControlBlock,
  Transaction,
} from '@scure/btc-signer'
import { equalBytes } from '@scure/btc-signer/utils.js'
import { toXOnlyPublicKey } from '../addresses/taproot'
import type { BitcoinNetwork } from '../networks'
import { dustLimitFor } from '../transactions/amounts'
import { schnorrSignatureLength } from '../transactions/sighash'
import { feeForVirtualSize } from '../transactions/size'
import { decodeByteStrings, encodeByteStrings } from './byte-strings'
import { envelopeOf, envelopeScript, utf8Text } from './envelope'

// A miniscript wallet's backup, kept on chain for good: the backup file's text as the content, and a
// lookup tag for each key that opens it as the metadata, so a seed finds its wallets' backups
// without knowing them. The commit pays a Taproot address whose one leaf holds the envelope, and
// the reveal, signed by a key made for this backup alone, burns the inscription: it sends it to
// BIP341's unspendable key, which nobody holds, so no wallet spends it by mistake. Not to
// OP_RETURN, which Bitcoin Core's broadcast refuses to pay a sat to, as Esplora's does.

export type BackupInscription = { text: string; tags: string[] } // tags in hex

// A backup a finder read from its reveal, with the tags it asked that the index files it under and
// the reveal carries: at least one.
export type FoundBackup = { inscriptionId: string; text: string; filedUnder: string[] }

export type BackupSource = {
  revealKey: Uint8Array // private
  text: string
  tags: readonly string[]
  network: BitcoinNetwork
}

export type CommitCoin = { txid: string; vout: number; amount: bigint }

export const saffronMetaprotocol = 'saffron'
export const backupContentType = 'text/plain;charset=utf-8'

const lookupTagName = 'saffron-backup/key'
const tagLength = 32
const replaceable = 0xfffffffd
const burnAmount = dustLimitFor('p2tr')
const transactionOptions = { allowUnknownOutputs: true, allowUnknownInputs: true }
const inscriptionIdPattern = /^([0-9a-f]{64})i0$/

let keptBurnScript: Uint8Array | null = null

// The script of an output to BIP341's unspendable key. Tweaking the key multiplies a curve point,
// so it is worked out when a backup first needs it, not as every page that imports core loads.
function burnScript(): Uint8Array {
  keptBurnScript ??= p2tr(TAPROOT_UNSPENDABLE_KEY).script

  return keptBurnScript
}

export function backupLookupTag(publicKey: Uint8Array): string {
  return hex.encode(schnorr.utils.taggedHash(lookupTagName, toXOnlyPublicKey(publicKey)))
}

export function newRevealKey(): Uint8Array {
  return schnorr.utils.randomSecretKey()
}

// What the commit pays the envelope's address: the reveal's fee at this rate and the burned coin.
export function backupCommit(
  source: BackupSource,
  feeRate: number,
): { address: string; amount: bigint } {
  const commitment = commitmentOf(source)
  const placeholder = { txid: '00'.repeat(32), vout: 0, amount: 0n }
  const { vsize } = revealTransaction(
    commitment,
    placeholder,
    new Uint8Array(schnorrSignatureLength),
  )

  return { address: commitment.address, amount: feeForVirtualSize(vsize, feeRate) + burnAmount }
}

let utf8Encoder: TextEncoder | null = null

// The reveal spends the commit's coin whole: what the burned coin doesn't keep is its fee.
export function backupReveal(
  source: BackupSource,
  commit: CommitCoin,
): { hex: string; inscriptionId: string } {
  const commitment = commitmentOf(source)
  const transaction = revealTransaction(commitment, commit, new Uint8Array(schnorrSignatureLength))
  const sighash = transaction.preimageWitnessV1(
    0,
    [commitment.script],
    SigHash.DEFAULT,
    [commit.amount],
    undefined,
    commitment.leaf,
    commitment.leafVersion,
  )

  transaction.updateInput(0, {
    finalScriptWitness: [
      schnorr.sign(sighash, source.revealKey),
      commitment.leaf,
      commitment.controlBlock,
    ],
  })

  return { hex: hex.encode(transaction.extract()), inscriptionId: `${transaction.id}i0` }
}

// The backup a reveal inscribed and burned, or null for any other transaction.
export function readBackupInscription(source: string | Transaction): BackupInscription | null {
  const transaction = typeof source === 'string' ? decodedTransaction(source) : source

  if (!transaction || transaction.inputsLength === 0 || transaction.outputsLength === 0) return null

  const witness = transaction.getInput(0).finalScriptWitness
  const output = transaction.getOutput(0)

  if (witness?.length !== 3 || !witness[1]) return null
  if (!output.script || !equalBytes(output.script, burnScript()) || !output.amount) return null

  const envelope = envelopeOf(witness[1])

  if (!envelope) return null

  const { contentType, metaprotocol, metadata, body } = envelope.inscription

  if (contentType !== backupContentType || metaprotocol !== saffronMetaprotocol) return null

  const tags = decodeByteStrings(metadata)

  if (!tags || tags.length === 0 || tags.some((tag) => tag.length !== tagLength)) return null

  const text = utf8Text(body)

  if (text === null) return null

  return { text, tags: tags.map((tag) => hex.encode(tag)) }
}

// The reveal's txid, for an inscription a reveal's first input made.
export function backupInscriptionTxid(inscriptionId: string): string | null {
  return inscriptionIdPattern.exec(inscriptionId)?.[1] ?? null
}

type Commitment = {
  address: string
  script: Uint8Array
  leaf: Uint8Array
  leafVersion: number
  controlBlock: Uint8Array
}

function commitmentOf({ revealKey, text, tags, network }: BackupSource): Commitment {
  utf8Encoder ??= new TextEncoder()
  const publicKey = schnorr.getPublicKey(revealKey)
  const leaf = envelopeScript(publicKey, {
    contentType: backupContentType,
    metaprotocol: saffronMetaprotocol,
    metadata: encodeByteStrings(tags.map((tag) => hex.decode(tag))),
    body: utf8Encoder.encode(text),
  })
  const payment = p2tr(publicKey, { script: leaf }, network.addressFormat, true)
  const [controlBlock, scriptWithVersion] = payment.tapLeafScript?.[0] ?? []
  // The control block's first byte carries the output key's parity too.
  const leafVersion = scriptWithVersion?.at(-1)

  if (!payment.address || !controlBlock || leafVersion === undefined) {
    throw new Error("The backup's envelope has no Taproot address")
  }

  return {
    address: payment.address,
    script: payment.script,
    leaf,
    leafVersion,
    controlBlock: TaprootControlBlock.encode(controlBlock),
  }
}

function revealTransaction(
  commitment: Commitment,
  commit: CommitCoin,
  signature: Uint8Array,
): Transaction {
  const transaction = new Transaction({ version: 2, ...transactionOptions })

  transaction.addInput({
    txid: commit.txid,
    index: commit.vout,
    sequence: replaceable,
    witnessUtxo: { script: commitment.script, amount: commit.amount },
  })
  transaction.addOutput({ script: burnScript(), amount: burnAmount })
  transaction.updateInput(0, {
    finalScriptWitness: [signature, commitment.leaf, commitment.controlBlock],
  })

  return transaction
}

function decodedTransaction(transactionHex: string): Transaction | null {
  try {
    return Transaction.fromRaw(hex.decode(transactionHex), transactionOptions)
  } catch {
    return null
  }
}
