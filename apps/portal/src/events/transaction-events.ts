import { txidPattern } from '@saffron/chain'
import { inputOutpoints, isCount, transactionIdOf } from '@saffron/core'
import { parseSpendPath, type RawSignature, type SpendPath } from '@saffron/miniscript'

// A proposal names an unsigned transaction and the path it spends along. Members sign it on
// their own side, after rebuilding it from their own reads, and post only their signatures.
// Each member reads its change from the transaction itself.

export type ProposalEvent = {
  kind: 'proposal'
  transaction: string // unsigned, hex
  path: SpendPath // one of the wallet's paths, as each member's engine lists it
}

export type SignaturesEvent = { kind: 'signatures'; txid: string; signatures: RawSignature[] }

// Counts only while no signature for the transaction verifies, whenever that signature came: a
// signed transaction stays spendable until a replacement spends one of its coins.
export type CancelEvent = { kind: 'cancel'; txid: string }

export type TransactionEvent = ProposalEvent | SignaturesEvent | CancelEvent

const transactionKinds: Record<TransactionEvent['kind'], true> = {
  proposal: true,
  signatures: true,
  cancel: true,
}

const hexPattern = /^(?:[0-9a-f]{2})+$/
const maximumSignatures = 1_000
const maximumSignatureLength = 146 // a DER signature and its sighash byte, in hex

export function isTransactionEvent(event: { kind: string }): boolean {
  return Object.hasOwn(transactionKinds, event.kind)
}

export function parseTransactionEvent(value: Record<string, unknown>): TransactionEvent | null {
  switch (value.kind) {
    case 'proposal':
      return parseProposal(value)
    case 'signatures':
      return parseSignatures(value)
    case 'cancel':
      return typeof value.txid === 'string' && txidPattern.test(value.txid)
        ? { kind: 'cancel', txid: value.txid }
        : null
    default:
      return null
  }
}

function parseProposal(value: Record<string, unknown>) {
  const { transaction } = value
  const path = parseSpendPath(value.path)

  if (typeof transaction !== 'string' || !hexPattern.test(transaction)) return null
  if (!path) return null

  try {
    transactionIdOf(transaction)

    if (inputOutpoints(transaction).length === 0) return null
  } catch {
    return null
  }

  return { kind: 'proposal' as const, transaction, path }
}

function parseSignatures({ txid, signatures }: Record<string, unknown>) {
  if (typeof txid !== 'string' || !txidPattern.test(txid)) return null
  if (!Array.isArray(signatures) || signatures.length === 0) return null
  if (signatures.length > maximumSignatures) return null

  const parsed = signatures.map(parseSignature)

  if (parsed.some((signature) => signature === null)) return null

  return { kind: 'signatures' as const, txid, signatures: parsed as RawSignature[] }
}

function parseSignature(value: unknown): RawSignature | null {
  if (typeof value !== 'object' || value === null) return null

  const { input, key, signature } = value as Record<string, unknown>

  if (!isCount(input) || !isCount(key)) return null
  if (typeof signature !== 'string' || !hexPattern.test(signature)) return null
  if (signature.length > maximumSignatureLength) return null

  return { input, key, signature }
}
