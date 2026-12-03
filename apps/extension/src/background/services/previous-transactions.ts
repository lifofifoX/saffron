import { transactionHexes } from '@saffron/chain'
import {
  addPreviousTransactions,
  attachPreviousTransactions,
  checkPreviousTransactions,
  needsPreviousTransaction,
  needsPreviousTransactionToBuild,
  type TransactionPlan,
  type WalletUtxo,
} from '@saffron/core'
import type { WalletNetwork } from '../../shared/wallet-types'
import { chainClients } from './chain-clients'

// Fetched before coin selection, since a plan can't be built without them.
export async function withLegacyPreviousTransactions(
  utxos: WalletUtxo[],
  network: WalletNetwork,
): Promise<WalletUtxo[]> {
  return withPreviousTransactionsWhere(utxos, network, needsPreviousTransactionToBuild)
}

// For a hardware signer, which checks each SegWit v0 coin's amount with its funding transaction.
export async function withDevicePreviousTransactions(
  utxos: WalletUtxo[],
  network: WalletNetwork,
): Promise<WalletUtxo[]> {
  return withPreviousTransactionsWhere(utxos, network, needsPreviousTransaction)
}

async function withPreviousTransactionsWhere(
  utxos: WalletUtxo[],
  network: WalletNetwork,
  needs: (utxo: WalletUtxo) => boolean,
): Promise<WalletUtxo[]> {
  const missing = utxos.filter((utxo) => needs(utxo) && !utxo.previousTransactionHex)

  return addPreviousTransactions(utxos, await fetchPreviousTransactions(missing, network))
}

// Fetched only for the inputs coin selection picked, not for every spendable coin. A script coin's
// stay out of the plan: its signer reads and checks each once (checkPlanPreviousTransactions).
export async function withPreviousTransactions(
  plan: TransactionPlan,
  network: WalletNetwork,
): Promise<TransactionPlan> {
  const missing = plan.inputs.filter(
    (utxo) =>
      utxo.spend.kind === 'key' && needsPreviousTransaction(utxo) && !utxo.previousTransactionHex,
  )

  if (missing.length === 0) return plan

  return attachPreviousTransactions(plan, await fetchPreviousTransactions(missing, network))
}

// The amount check alone, for a plan whose PSBT stays with Saffron's own signing: each funding
// transaction is read and decoded once, not copied into every input.
export async function checkPlanPreviousTransactions(
  plan: TransactionPlan,
  network: WalletNetwork,
): Promise<void> {
  await checkCoinPreviousTransactions(plan.inputs, network)
}

export async function checkCoinPreviousTransactions(
  coins: readonly WalletUtxo[],
  network: WalletNetwork,
): Promise<void> {
  const needed = coins.filter(needsPreviousTransaction)

  if (needed.length === 0) return

  // A funding transaction read for this review already is checked as it is, not read again.
  const attached = needed.flatMap(({ txid, previousTransactionHex }) =>
    previousTransactionHex ? [[txid, previousTransactionHex] as const] : [],
  )
  const fetched = await fetchPreviousTransactions(
    needed.filter((utxo) => !utxo.previousTransactionHex),
    network,
  )

  checkPreviousTransactions(coins, new Map([...attached, ...fetched]))
}

async function fetchPreviousTransactions(
  utxos: WalletUtxo[],
  network: WalletNetwork,
): Promise<Map<string, string>> {
  const { esplora } = await chainClients(network)

  return transactionHexes(
    esplora,
    utxos.map((utxo) => utxo.txid),
  )
}
