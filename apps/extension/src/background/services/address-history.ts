import {
  type EsploraAddressStats,
  type EsploraClient,
  type EsploraStats,
  type EsploraTransaction,
  type EsploraUtxo,
  historyLength,
  requestConcurrency,
  statsConcurrency,
  transactionCountOf,
} from '@saffron/chain'
import { outpointOf } from '@saffron/core'
import { sessionKeys } from '../../shared/storage-keys'
import { readStorage, removeStorage, writeSession } from '../storage/extension-storage'
import { LockedError, onLock, requireSession, watchForLock } from './session'
import type { WalletAddress } from './wallet-addresses'

// An address's last read. Its new coins are the ones it lists that no sync has counted yet: a coin
// stays new, through every read that lists it, until a sync has checked a read with it and counted
// it (`acceptCoins`).
type CachedHistory = {
  checkedGaps?: string
  stats: EsploraAddressStats
  utxos: EsploraUtxo[]
  transactions: EsploraTransaction[]
  newCoins: EsploraUtxo[]
}

export type AddressHistory = CachedHistory & { walletAddress: WalletAddress }

type HistoryCache = Map<string, CachedHistory>

// `unsaved` says the cache holds a read that session storage doesn't.
type LiveCache = { scope: string; histories: Promise<HistoryCache>; unsaved: boolean }

export type TakenCache = { live: LiveCache; histories: HistoryCache; lockedSince: () => boolean }

type SerializedUtxo = Omit<EsploraUtxo, 'value'> & { value: string }

type SerializedTransaction = Omit<EsploraTransaction, 'inputs' | 'outputs'> & {
  inputs: { outpoint: string | null; address: string | null; value: string }[]
  outputs: { address: string | null; value: string }[]
}

type SerializedHistory = {
  checkedGaps?: string
  stats: EsploraAddressStats
  utxos: SerializedUtxo[]
  transactions: SerializedTransaction[]
  newCoins: SerializedUtxo[]
}

type SerializedKeptReads = { scope: string; reads: [string, SerializedHistory][] }

// Session storage holds 10 MB by Chrome's count, which takes a string at a byte a character and
// the kept snapshots at about three times their JSON, so up to 9 MB. Whoever pays an address picks
// how large its transactions are, so larger reads aren't kept.
export const keptReadCharacters = 1_000_000

// Each address's last read, for one scope at a time: one wallet's reads from one Esplora on one
// network. They are kept in session storage too, for a service worker Chrome starts again, and a
// lock drops both.
let live: LiveCache | null = null

onLock(() => {
  live = null
})

// A sync takes the cache before its first request to Esplora and reads and writes only that one.
// So after a lock or a wallet's removal, a sync that was reading writes to a cache nothing reads
// any more, and keeps nothing. The scope names the server, so a last read is never handed to a read
// of another one.
export async function historyCache(scope: string): Promise<TakenCache> {
  const lockedSince = watchForLock()

  await requireSession()

  // A lock that landed meanwhile has dropped the cache, and nothing this take read may follow it.
  if (lockedSince()) throw new LockedError()

  const taken = live?.scope === scope ? live : takeKeptReads(scope)

  live = taken

  return { live: taken, histories: await taken.histories, lockedSince }
}

export async function forgetLastReads(): Promise<void> {
  live = null
  await removeStorage('session', sessionKeys.lastReads)
}

// Each address's stats are read with the wider stats pool, and any address whose read is missing
// or stale immediately enters the narrower history pool while the rest of the stats run.
export function loadHistories(
  cache: TakenCache,
  addresses: WalletAddress[],
  esplora: EsploraClient,
): Promise<AddressHistory[]> {
  if (addresses.length === 0) return Promise.resolve([])

  return new Promise((resolve, reject) => {
    const results = new Array<AddressHistory>(addresses.length)
    const pending: {
      position: number
      walletAddress: WalletAddress
      stats: EsploraAddressStats
    }[] = []
    let nextStats = 0
    let runningHistories = 0
    let remaining = addresses.length
    let stopped = false

    const fail = (error: unknown) => {
      if (stopped) return
      stopped = true
      reject(error)
    }

    const complete = (position: number, entry: AddressHistory) => {
      if (stopped) return
      results[position] = entry
      remaining -= 1
      if (remaining === 0) resolve(results)
    }

    const pumpHistories = () => {
      while (!stopped && runningHistories < requestConcurrency && pending.length > 0) {
        const item = pending.shift()
        if (!item) break
        runningHistories += 1
        loadHistory(item.walletAddress.address, item.stats, esplora, cache).then((history) => {
          runningHistories -= 1
          complete(item.position, { walletAddress: item.walletAddress, ...history })
          pumpHistories()
        }, fail)
      }
    }

    const statsWorker = async () => {
      try {
        while (!stopped && nextStats < addresses.length) {
          const position = nextStats
          nextStats += 1
          const walletAddress = addresses[position] as WalletAddress
          const stats = await esplora.addressStats(walletAddress.address)

          if (stopped) return

          const cached = cache.histories.get(walletAddress.address)

          if (cached && isCurrent(cached, stats)) {
            complete(position, { walletAddress, ...cached })
            continue
          }

          pending.push({ position, walletAddress, stats })
          pumpHistories()
        }
      } catch (error) {
        fail(error)
      }
    }

    const workerCount = Math.min(statsConcurrency, addresses.length)

    for (let worker = 0; worker < workerCount; worker += 1) void statsWorker()
  })
}

// The coins the reads count that are spent, by outpoint. A manual scan's bulk pages can show a
// spend before any address history does. Each address is read at its own moment, so a coin
// that moved between two of the wallet's addresses meanwhile can be in the read of the
// address it left, made before, while what it paid is in the read of the address it reached, made
// after, and both would count. The transaction that paid a coin says what it spent, and the reads
// list it unless its address's history is full without it. Only then, when a new coin was paid by
// a transaction no read lists, is Esplora asked which of the coins are spent.
export async function countedSpentCoins(
  histories: readonly AddressHistory[],
  coins: readonly EsploraUtxo[],
  esplora: EsploraClient,
  listed: ReadonlyMap<string, EsploraTransaction> = listedTransactionMap(histories),
  observedSpentOutpoints?: ReadonlySet<string>,
): Promise<Set<string>> {
  const spentByListed = new Set<string>()

  for (const { inputs } of listed.values()) {
    for (const { outpoint } of inputs) {
      if (outpoint !== null) spentByListed.add(outpoint)
    }
  }

  const counted: string[] = []
  const spent = new Set<string>()

  for (const coin of coins) {
    const outpoint = outpointOf(coin)

    counted.push(outpoint)
    if (spentByListed.has(outpoint) || observedSpentOutpoints?.has(outpoint)) spent.add(outpoint)
  }

  if (spent.size > 0) return spent

  const paidUnlisted = histories.some(({ newCoins }) =>
    newCoins.some(({ txid }) => !listed.has(txid)),
  )

  if (!paidUnlisted) return spent

  const spenders = await esplora.outputSpenders(counted)

  return new Set(counted.filter((outpoint) => (spenders.get(outpoint) ?? null) !== null))
}

// The transactions the reads list that spend a coin another listed one spends, by txid, so only
// one of each such pair can stand. A payment replaced between two addresses' reads is the original
// in the read made before and its replacement in the read made after, and both would count: the
// coins each paid, or the coins of a transaction that spent what the original paid.
export function rivalTransactions(
  histories: readonly AddressHistory[],
  listed: ReadonlyMap<string, EsploraTransaction> = listedTransactionMap(histories),
): Set<string> {
  const spenders = new Map<string, string>()
  const rivals = new Set<string>()

  for (const { txid, inputs } of listed.values()) {
    for (const { outpoint } of inputs) {
      if (outpoint === null) continue

      const other = spenders.get(outpoint)

      if (other === undefined) spenders.set(outpoint, txid)
      else rivals.add(other).add(txid)
    }
  }

  return rivals
}

// The transactions the reads list, each once by txid: one that spends from several of the wallet's
// addresses is in the history of each.
export function listedTransactionMap(
  histories: readonly AddressHistory[],
): Map<string, EsploraTransaction> {
  const listed = new Map<string, EsploraTransaction>()

  for (const { transactions } of histories) {
    for (const transaction of transactions) listed.set(transaction.txid, transaction)
  }

  return listed
}

// Where the reads disagree, one of them is wrong: the one that lists a spent coin or the one that
// lists what spent it, or one of those that list two transactions spending the same coin, or a
// coin either paid, which a full history lists without its transaction. A wrong read can still
// agree with its address's stats: a server that was behind listed another coin of the same value,
// or a reorganisation left a payment of the same value in another's place. So none of them is its
// address's last read any longer, and their addresses are read anew.
export function forgetReads(
  cache: TakenCache,
  histories: readonly AddressHistory[],
  spent: ReadonlySet<string>,
  rivals: ReadonlySet<string>,
): void {
  for (const { walletAddress, utxos, transactions } of histories) {
    const listsSpent = utxos.some((coin) => spent.has(outpointOf(coin)) || rivals.has(coin.txid))
    const listsDisputed = transactions.some(
      ({ txid, inputs }) =>
        rivals.has(txid) || inputs.some(({ outpoint }) => outpoint !== null && spent.has(outpoint)),
    )

    if (listsSpent || listsDisputed) cache.histories.delete(walletAddress.address)
  }
}

// A sync that checked the reads and counts their coins makes those coins new no longer. A read
// another one has replaced in the cache meanwhile keeps its own.
export function acceptCoins(
  cache: TakenCache,
  histories: readonly AddressHistory[],
  checkedGaps?: string,
): void {
  for (const { walletAddress, utxos, newCoins } of histories) {
    const cached = cache.histories.get(walletAddress.address)

    if (cached?.utxos !== utxos) continue
    if (newCoins.length === 0 && (!checkedGaps || cached.checkedGaps === checkedGaps)) continue

    cache.histories.set(walletAddress.address, {
      ...cached,
      newCoins: [],
      ...(checkedGaps && { checkedGaps }),
    })
    cache.live.unsaved = true
  }
}

// Writes the reads to session storage when the cache holds one it lacks. A read stays unsaved
// until a write that holds it has succeeded, so one a failed sync made is kept by the next sync,
// which reads nothing again.
export async function saveReads(cache: TakenCache): Promise<void> {
  if (!cache.live.unsaved) return

  cache.live.unsaved = false

  try {
    await keepReads(cache)
  } catch (error) {
    cache.live.unsaved = true

    throw error
  }
}

// A failed read of storage isn't kept, so the next sync reads it again.
function takeKeptReads(scope: string): LiveCache {
  const taken: LiveCache = { scope, histories: readKeptReads(scope), unsaved: false }

  taken.histories.catch(() => {
    if (live === taken) live = null
  })

  return taken
}

async function readKeptReads(scope: string): Promise<HistoryCache> {
  const encoded = await readStorage<string>('session', sessionKeys.lastReads)

  if (encoded === null) return new Map()

  const kept = JSON.parse(encoded) as SerializedKeptReads

  if (kept.scope !== scope) return new Map()

  return new Map(kept.reads.map(([address, history]) => [address, deserializeHistory(history)]))
}

// A lock lists what it removes before it removes it, so reads written while one is under way would
// stay behind it, and are removed again.
async function keepReads(cache: TakenCache): Promise<void> {
  if (!isKept(cache)) return

  const header = `{"scope":${JSON.stringify(cache.live.scope)},"reads":[`
  const pairs: string[] = []
  let totalLength = header.length + 2

  for (const [address, history] of cache.histories) {
    const pair = `[${JSON.stringify(address)},${JSON.stringify(serializeHistory(history))}]`

    totalLength += pair.length + (pairs.length > 0 ? 1 : 0)

    if (totalLength > keptReadCharacters) {
      await removeStorage('session', sessionKeys.lastReads)
      return
    }

    pairs.push(pair)
  }

  const encoded = `${header}${pairs.join(',')}]}`

  await writeSession(sessionKeys.lastReads, encoded)

  if (!isKept(cache)) await removeStorage('session', sessionKeys.lastReads)
}

function serializeUtxo(utxo: EsploraUtxo): SerializedUtxo {
  return { ...utxo, value: utxo.value.toString() }
}

function deserializeUtxo(utxo: SerializedUtxo): EsploraUtxo {
  return { ...utxo, value: BigInt(utxo.value) }
}

function serializeHistory(history: CachedHistory): SerializedHistory {
  return {
    ...(history.checkedGaps && { checkedGaps: history.checkedGaps }),
    stats: history.stats,
    utxos: history.utxos.map(serializeUtxo),
    transactions: history.transactions.map((transaction) => ({
      ...transaction,
      inputs: transaction.inputs.map((input) => ({ ...input, value: input.value.toString() })),
      outputs: transaction.outputs.map((output) => ({ ...output, value: output.value.toString() })),
    })),
    newCoins: history.newCoins.map(serializeUtxo),
  }
}

function deserializeHistory(history: SerializedHistory): CachedHistory {
  return {
    ...(history.checkedGaps && { checkedGaps: history.checkedGaps }),
    stats: history.stats,
    utxos: history.utxos.map(deserializeUtxo),
    transactions: history.transactions.map((transaction) => ({
      ...transaction,
      inputs: transaction.inputs.map((input) => ({ ...input, value: BigInt(input.value) })),
      outputs: transaction.outputs.map((output) => ({ ...output, value: BigInt(output.value) })),
    })),
    newCoins: history.newCoins.map(deserializeUtxo),
  }
}

// A cache that a lock, a wallet's removal or another scope's read dropped keeps nothing.
function isKept(cache: TakenCache): boolean {
  return live === cache.live && !cache.lockedSince()
}

// A read of the transactions is handed the last one, and asks only for what a block's hash
// doesn't fix.
async function loadHistory(
  address: string,
  stats: EsploraAddressStats,
  esplora: EsploraClient,
  cache: TakenCache,
): Promise<CachedHistory> {
  const cached = cache.histories.get(address)

  if (cached && isCurrent(cached, stats)) return cached

  const used = transactionCountOf(stats) > 0
  const [utxos, transactions] = await Promise.all([
    used ? esplora.addressUtxos(address) : [],
    used ? esplora.addressTransactions(address, cached?.transactions) : [],
  ])
  const stillNew = new Set(cached?.newCoins.map(outpointOf))
  const counted = new Set(
    cached?.utxos.map(outpointOf).filter((outpoint) => !stillNew.has(outpoint)),
  )
  const history = {
    stats,
    utxos,
    transactions,
    newCoins: utxos.filter((coin) => !counted.has(outpointOf(coin))),
  }

  cache.histories.set(address, history)
  cache.live.unsaved = true

  return history
}

// The UTXO list includes mempool payments and excludes coins already spent in the mempool.
export function historyMatchesStats({ stats, utxos, transactions }: CachedHistory): boolean {
  const { confirmed, mempool } = stats
  const confirmedCount = confirmed.fundedOutputCount - confirmed.spentOutputCount
  const mempoolCount = mempool.fundedOutputCount - mempool.spentOutputCount
  if (utxos.length !== confirmedCount + mempoolCount) return false
  if (transactions.length !== Math.min(historyLength, transactionCountOf(stats))) return false

  // Esplora lists mempool transactions first, then confirmed transactions up to the same bound.
  const unconfirmed = transactions.filter(({ blockHash }) => blockHash === null).length
  if (unconfirmed !== Math.min(historyLength, mempool.transactionCount)) return false

  let coinsValue = 0n
  for (const { blockHash, value } of utxos) {
    if ((blockHash === null ? mempool : confirmed).transactionCount === 0) return false
    coinsValue += value
  }
  const confirmedValue = BigInt(confirmed.fundedSum) - BigInt(confirmed.spentSum)
  const mempoolValue = BigInt(mempool.fundedSum) - BigInt(mempool.spentSum)
  return coinsValue === confirmedValue + mempoolValue
}

// A last read can be reused only when confirmed throughout. A replacement in the mempool can
// leave the address's stats unchanged.
function isCurrent(cached: CachedHistory, stats: EsploraAddressStats): boolean {
  return (
    stats.mempool.transactionCount === 0 &&
    sameStats(cached.stats.confirmed, stats.confirmed) &&
    sameStats(cached.stats.mempool, stats.mempool) &&
    historyMatchesStats(cached)
  )
}

function sameStats(left: EsploraStats, right: EsploraStats): boolean {
  return (
    left.transactionCount === right.transactionCount &&
    left.fundedOutputCount === right.fundedOutputCount &&
    left.fundedSum === right.fundedSum &&
    left.spentOutputCount === right.spentOutputCount &&
    left.spentSum === right.spentSum
  )
}
