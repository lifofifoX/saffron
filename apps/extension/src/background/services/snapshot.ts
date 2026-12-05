import type { EsploraTransaction, OrdClient } from '@saffron/chain'
import {
  balancesOf,
  confirmationsAt,
  feeRateOf,
  isPending,
  isProtected,
  isStrayBitcoin,
  outpointOf,
  type PaidFee,
  type ProtectionContext,
  packageOf,
  protectionReasons,
  sumValues,
  type WalletUtxo,
} from '@saffron/core'
import { isDue, type Opening } from '@saffron/miniscript'
import {
  type ActivityList,
  activityPageSize,
  type Balances,
  type PendingBump,
  type SnapshotInscription,
  type SnapshotUtxo,
} from '../../shared/wallet-types'
import type { SentTransaction } from '../state/wallet-state'
import type { AddressHistory } from './address-history'
import type { InscriptionDetails } from './inscription-details'

// A read of an address's history, and for Activity's older pages the chain's pages read after it.
// `ended` says those pages reached the address's first transaction.
export type LoadedHistory = Pick<AddressHistory, 'stats' | 'transactions'> & { ended?: boolean }

export function snapshotUtxos(
  utxos: WalletUtxo[],
  context: ProtectionContext,
  openings: (Opening | null)[],
  feeCoins: ReadonlySet<string>,
): SnapshotUtxo[] {
  return utxos.map((utxo, position) => {
    const outpoint = outpointOf(utxo)
    const opening = openings[position] ?? null

    return {
      outpoint,
      value: utxo.value.toString(),
      address: utxo.address,
      role: utxo.role,
      confirmations: utxo.confirmations,
      pending: isPending(utxo),
      inscriptionCount: utxo.inscriptionCount,
      strayBitcoin: isStrayBitcoin(utxo),
      plain: feeCoins.has(outpoint),
      protectionReasons: protectionReasons(utxo, context),
      opensIn: opening?.remaining ?? null,
      openingDue: isDue(opening),
    }
  })
}

export function computeBalances(utxos: WalletUtxo[], context: ProtectionContext): Balances {
  const balances = balancesOf(utxos, context)

  return {
    total: balances.total.toString(),
    available: balances.available.toString(),
    pending: balances.pending.toString(),
    protected: balances.protected.toString(),
  }
}

export function snapshotInscriptions(
  utxos: WalletUtxo[],
  context: ProtectionContext,
  details: ReadonlyMap<string, InscriptionDetails>,
  ord: OrdClient,
  previews: boolean,
): SnapshotInscription[] {
  const inscriptions: SnapshotInscription[] = []

  for (const utxo of utxos) {
    if (utxo.inscriptions.length === 0) continue

    const outpoint = outpointOf(utxo)
    const postage = utxo.value.toString()
    const isUtxoProtected = isProtected(utxo, context)

    for (const id of utxo.inscriptions) {
      const detail = details.get(id)

      inscriptions.push({
        id,
        number: detail?.number ?? null,
        contentType: detail?.contentType ?? null,
        outpoint,
        postage,
        address: utxo.address,
        protected: isUtxoProtected,
        contentUrl: ord.contentUrl(id),
        previewUrl: previews ? ord.previewUrl(id) : null,
        parents: detail?.parents ?? [],
      })
    }
  }

  return inscriptions.sort(highestNumberFirst)
}

// Cursed inscriptions have negative numbers, so ones not read yet go after every number.
function highestNumberFirst(first: SnapshotInscription, second: SnapshotInscription): number {
  if (first.number === null) return second.number === null ? 0 : 1
  if (second.number === null) return -1

  return second.number - first.number
}

// What Activity needs to offer bumps: Saffron's own sends, the wallet's coins a child may spend
// (`canPayForParent` in core, and not locked), and the plain coins that would pay its fee.
export type BumpContext = {
  sent: readonly SentTransaction[]
  childCoins: ReadonlySet<string> // outpoints
  feeCoins: ReadonlySet<string> // outpoints
}

// What the reads list of the wallet's history without gaps: its transactions from `floor` up,
// newest first, and whether that is every one.
export type ActivityReach = {
  transactions: EsploraTransaction[]
  known: ReadonlyMap<string, EsploraTransaction> // every one the reads list, by txid
  floor: number
  whole: boolean
}

export function activityReach(histories: readonly LoadedHistory[]): ActivityReach {
  let floor = 0
  let whole = true
  const known = new Map<string, EsploraTransaction>()

  for (const history of histories) {
    const reach = historyReach(history)

    if (!reach.whole) whole = false
    if (reach.floor > floor) floor = reach.floor

    for (const transaction of history.transactions) {
      known.set(transaction.txid, transaction)
    }
  }

  const transactions: EsploraTransaction[] = []

  for (const transaction of known.values()) {
    if (transaction.blockHeight === null || transaction.blockHeight >= floor) {
      transactions.push(transaction)
    }
  }

  transactions.sort(newestFirst)

  return { transactions, known, floor, whole }
}

// The newest `limit` of them, as Activity lists them.
export function buildActivity(
  histories: readonly LoadedHistory[],
  walletAddresses: ReadonlySet<string>,
  tipHeight: number,
  bumps: BumpContext,
  limit = activityPageSize,
): ActivityList {
  return buildActivityFromReach(activityReach(histories), walletAddresses, tipHeight, bumps, limit)
}

export function buildActivityFromReach(
  { transactions, known, whole }: ActivityReach,
  walletAddresses: ReadonlySet<string>,
  tipHeight: number,
  bumps: BumpContext,
  limit = activityPageSize,
): ActivityList {
  const wallet: Wallet = {
    addresses: walletAddresses,
    transactions: known,
    sends: new Map(bumps.sent.map((entry) => [entry.txid, entry])),
    childCoins: bumps.childCoins,
    feeCoins: bumps.feeCoins,
  }

  return {
    activity: transactions.slice(0, limit).map((transaction) => ({
      txid: transaction.txid,
      netValue: netValue(transaction, walletAddresses).toString(),
      confirmations: confirmationsAt(transaction.blockHeight, tipHeight),
      blockHeight: transaction.blockHeight,
      blockTime: transaction.blockTime,
      bump: pendingBump(transaction, wallet),
    })),
    more: transactions.length > limit || !whole,
  }
}

// A cancel takes back what a send pays outside the wallet, so a send paying only the wallet has
// nothing to cancel, unless its fee took SATS of a coin a cancel returns whole.
function paysOthers(
  outputs: readonly { address: string | null }[],
  isOwn: (address: string) => boolean,
): boolean {
  return outputs.some((output) => output.address !== null && !isOwn(output.address))
}

export function canCancel(
  send: Pick<SentTransaction, 'feeTookAssetSats'>,
  outputs: readonly { address: string | null }[],
  isOwn: (address: string) => boolean,
): boolean {
  return send.feeTookAssetSats === true || paysOthers(outputs, isOwn)
}

type Wallet = {
  addresses: ReadonlySet<string>
  transactions: ReadonlyMap<string, EsploraTransaction> // every one listed, by txid
  sends: ReadonlyMap<string, SentTransaction> // Saffron's own, by txid
  childCoins: ReadonlySet<string>
  feeCoins: ReadonlySet<string>
}

// Miners weigh a child together with its waiting parent, and so does the rate shown.
function pendingBump(transaction: EsploraTransaction, wallet: Wallet): PendingBump | null {
  if (transaction.blockHeight !== null) return null

  const offer = bumpOffer(transaction, wallet)

  if (!offer) return null

  const parent = waitingParent(transaction, wallet)
  const paid = paidOf(transaction)

  return {
    feeRate: feeRateOf(parent ? packageOf(paidOf(parent), paid) : paid),
    withParent: parent !== null,
    ...offer,
  }
}

function waitingParent(transaction: EsploraTransaction, wallet: Wallet): EsploraTransaction | null {
  const paysFor = wallet.sends.get(transaction.txid)?.paysFor
  const parent = paysFor === undefined ? undefined : wallet.transactions.get(paysFor)

  return parent?.blockHeight === null ? parent : null
}

function paidOf(transaction: EsploraTransaction): PaidFee {
  return { fee: feeOf(transaction), virtualSize: transaction.virtualSize }
}

// What a transaction pays by Esplora's figures for its inputs.
export function feeOf(transaction: EsploraTransaction): bigint {
  return sumValues(transaction.inputs) - sumValues(transaction.outputs)
}

// A send of Saffron's own is replaced, unless a replacement took its place already. Any other gets
// a child while a coin it pays the wallet, not to change, is unspent and plain coins can pay; once
// a child spends it, that child is the one to speed up.
function bumpOffer(
  transaction: EsploraTransaction,
  wallet: Wallet,
): Pick<PendingBump, 'speedUp' | 'cancellable'> | null {
  const send = wallet.sends.get(transaction.txid)

  if (send) {
    if (send.replaced) return null

    const isOwn = (address: string) => wallet.addresses.has(address)

    return { speedUp: 'speed-up', cancellable: canCancel(send, transaction.outputs, isOwn) }
  }

  const waiting = transaction.outputs.some((_, vout) =>
    wallet.childCoins.has(`${transaction.txid}:${vout}`),
  )

  return waiting && wallet.feeCoins.size > 0 ? { speedUp: 'child', cancellable: false } : null
}

// A read of an address's history lists only its newest transactions, and their count can cut the
// oldest block it reaches in two. So for an address with more confirmed ones than it lists,
// activity starts above that block, or it would have gaps. A read that lists none sets no limit.
export function completeFrom(history: LoadedHistory): number {
  return historyReach(history).floor
}

// Whether a read lists every transaction its address has in blocks.
export function listsWhole(history: LoadedHistory): boolean {
  return historyReach(history).whole
}

export function historyReach(history: LoadedHistory): { floor: number; whole: boolean } {
  if (history.ended === true) return { floor: 0, whole: true }

  let count = 0
  let lowest = Number.POSITIVE_INFINITY

  for (const { blockHeight } of history.transactions) {
    if (blockHeight === null) continue
    count += 1
    if (blockHeight < lowest) lowest = blockHeight
  }

  const whole = count >= history.stats.confirmed.transactionCount

  return { floor: whole || count === 0 ? 0 : lowest + 1, whole }
}

function netValue(transaction: EsploraTransaction, walletAddresses: ReadonlySet<string>): bigint {
  let net = 0n

  for (const output of transaction.outputs) {
    if (output.address !== null && walletAddresses.has(output.address)) net += output.value
  }
  for (const input of transaction.inputs) {
    if (input.address !== null && walletAddresses.has(input.address)) net -= input.value
  }

  return net
}

function newestFirst(first: EsploraTransaction, second: EsploraTransaction): number {
  if (first.blockHeight === second.blockHeight) return 0
  if (first.blockHeight === null) return -1
  if (second.blockHeight === null) return 1

  return second.blockHeight - first.blockHeight
}
