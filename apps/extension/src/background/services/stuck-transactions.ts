import { type EsploraTransaction, mapWithConcurrency, requestConcurrency } from '@saffron/chain'
import {
  type BumpedTransaction,
  type PaidFee,
  readBumpedTransaction,
  type WalletUtxo,
} from '@saffron/core'
import type { WalletNetwork } from '../../shared/wallet-types'
import { feeOf } from './snapshot'
import { readOutputSpenders, readTransaction, readTransactionHex } from './sync'

// A transaction waiting in the mempool, as a fee bump reads it: from its raw form, with the fee
// Esplora's view of its inputs says it pays. A replacement prices the wallet's own send from its
// coins instead (`paidBy` in core); a child has only this.
export type StuckTransaction = BumpedTransaction & { hex: string; paid: PaidFee }

export const confirmedMessage = 'This transaction is in a block now.'
export const goneMessage =
  "Esplora doesn't have this transaction any more: another one took its coins."
export const descendantsMessage =
  "A transaction already spends this one's outputs, so Saffron can't replace it."
export const ancestorsMessage =
  "This transaction waits on more unconfirmed transactions than Saffron's fee bumps count. Wait for a block."

export async function readStuckTransaction(
  network: WalletNetwork,
  txid: string,
): Promise<StuckTransaction> {
  // Its raw form is read meanwhile, and a transaction that is gone or in a block says so first.
  const rawForm = readTransactionHex(network, txid)

  rawForm.catch(() => undefined)

  const transaction = await unconfirmedTransaction(network, txid)
  const hex = await rawForm
  const bumped = readBumpedTransaction(hex)

  return { ...bumped, hex, paid: { fee: feeOf(transaction), virtualSize: bumped.virtualSize } }
}

export function outpointsOf(stuck: Pick<BumpedTransaction, 'txid' | 'outputCount'>): string[] {
  return Array.from({ length: stuck.outputCount }, (_, vout) => `${stuck.txid}:${vout}`)
}

// A replacement takes over every output, so none may be spent yet.
export async function requireNoDescendants(
  network: WalletNetwork,
  stuck: BumpedTransaction,
): Promise<void> {
  const spenders = await readOutputSpenders(network, outpointsOf(stuck))

  if ([...spenders.values()].some((spender) => spender !== null)) {
    throw new Error(descendantsMessage)
  }
}

// What the one unconfirmed transaction these coins come from paid, which a bump keeps paying for;
// null when they are all confirmed. More than one, or one waiting on another, is refused.
export async function unconfirmedParent(
  network: WalletNetwork,
  coins: readonly WalletUtxo[],
): Promise<{ txid: string; paid: PaidFee } | null> {
  const txids = [
    ...new Set(coins.filter((coin) => coin.confirmations === 0).map((coin) => coin.txid)),
  ]
  const [txid, ...others] = txids

  if (!txid) return null
  if (others.length > 0) throw new Error(ancestorsMessage)

  const parent = await readStuckTransaction(network, txid)

  await requireConfirmedInputs(network, parent)

  return { txid, paid: parent.paid }
}

// A child pays for its parent alone, so the parent must spend only confirmed coins.
export async function requireConfirmedInputs(
  network: WalletNetwork,
  stuck: BumpedTransaction,
): Promise<void> {
  const funding = [...new Set(stuck.inputs.map((outpoint) => outpoint.split(':')[0] ?? ''))]
  const transactions = await mapWithConcurrency(funding, requestConcurrency, (txid) =>
    readTransaction(network, txid),
  )

  if (transactions.some((transaction) => !transaction || transaction.blockHeight === null)) {
    throw new Error(ancestorsMessage)
  }
}

async function unconfirmedTransaction(
  network: WalletNetwork,
  txid: string,
): Promise<EsploraTransaction> {
  const transaction = await readTransaction(network, txid)

  if (!transaction) throw new Error(goneMessage)
  if (transaction.blockHeight !== null) throw new Error(confirmedMessage)

  return transaction
}
