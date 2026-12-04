import { transactionHexes } from '@saffron/chain'
import {
  addPreviousTransactions,
  attachPreviousTransactions,
  checkPreviousTransactions,
  needsPreviousTransaction,
  needsPreviousTransactionToBuild,
  type TransactionPlan,
  type VerifiedPreviousOutput,
  type WalletUtxo,
} from '@saffron/core'
import type { WalletNetwork } from '../../shared/wallet-types'
import { chainClients } from './chain-clients'
import { onEndpointsChanged } from './endpoints'
import { onLock } from './session'

const maximumCachedTransactions = 500
const verifiedOutputs = new Map<string, readonly VerifiedPreviousOutput[]>()
let cacheGeneration = 0

function clearVerifiedOutputs(): void {
  cacheGeneration += 1
  verifiedOutputs.clear()
}

onLock(clearVerifiedOutputs)
onEndpointsChanged(clearVerifiedOutputs)

export function verifiedOutputsGeneration(): number {
  return cacheGeneration
}

export function cachedTransactionOutputs(
  txid: string,
): readonly VerifiedPreviousOutput[] | undefined {
  return verifiedOutputs.get(txid)
}

export function rememberTransactionOutputs(
  txid: string,
  outputs: readonly VerifiedPreviousOutput[],
  startedGeneration: number,
): void {
  if (startedGeneration !== cacheGeneration || verifiedOutputs.has(txid)) return

  if (verifiedOutputs.size >= maximumCachedTransactions) {
    const oldest = verifiedOutputs.keys().next().value

    if (oldest !== undefined) verifiedOutputs.delete(oldest)
  }

  verifiedOutputs.set(txid, outputs)
}

// Fetched before coin selection, since a plan can't be built without them.
export async function withLegacyPreviousTransactions(
  utxos: WalletUtxo[],
  network: WalletNetwork,
): Promise<WalletUtxo[]> {
  return withPreviousTransactionsWhere(utxos, network, needsPreviousTransactionToBuild)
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
  await verifyAndFetchCoinPreviousTransactions(coins, network, () => false)
}

// Fetches funding transactions once across all PSBTs in a site request: attaches raw hexes where
// building or a Ledger requires them, and checks every coin that needs its funding output verified.
export async function prepareSiteCoinPreviousTransactions(
  coins: readonly WalletUtxo[],
  network: WalletNetwork,
  attachAll: boolean,
): Promise<Map<string, string>> {
  return verifyAndFetchCoinPreviousTransactions(
    coins,
    network,
    attachAll ? needsPreviousTransaction : needsPreviousTransactionToBuild,
  )
}

async function verifyAndFetchCoinPreviousTransactions(
  coins: readonly WalletUtxo[],
  network: WalletNetwork,
  needsHex: (utxo: WalletUtxo) => boolean,
): Promise<Map<string, string>> {
  const needed = coins.filter(needsPreviousTransaction)

  if (needed.length === 0) return new Map()

  const startedGeneration = cacheGeneration
  // A funding transaction already attached is checked as it is, not read again.
  const attached = new Map(
    needed.flatMap(({ txid, previousTransactionHex }) =>
      previousTransactionHex ? [[txid, previousTransactionHex] as const] : [],
    ),
  )
  const cachedOutputs = new Map<string, readonly VerifiedPreviousOutput[]>()

  for (const { txid } of needed) {
    if (attached.has(txid) || cachedOutputs.has(txid)) continue

    const cached = verifiedOutputs.get(txid)

    if (cached) cachedOutputs.set(txid, cached)
  }

  const toFetch = needed.filter(
    (utxo) => !attached.has(utxo.txid) && (needsHex(utxo) || !cachedOutputs.has(utxo.txid)),
  )
  const fetched = await fetchPreviousTransactions(toFetch, network)
  const byTxid = new Map([...attached, ...fetched])
  const newlyVerified = checkPreviousTransactions(coins, byTxid, cachedOutputs)

  for (const [txid, outputs] of newlyVerified) {
    rememberTransactionOutputs(txid, outputs, startedGeneration)
  }

  return byTxid
}

async function fetchPreviousTransactions(
  utxos: WalletUtxo[],
  network: WalletNetwork,
): Promise<Map<string, string>> {
  if (utxos.length === 0) return new Map()

  const { esplora } = await chainClients(network)

  return transactionHexes(
    esplora,
    utxos.map((utxo) => utxo.txid),
  )
}
