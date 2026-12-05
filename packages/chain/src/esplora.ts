import { isCount, outpointOf, readRawTransaction, virtualSizeOf } from '@saffron/core'
import { chunksOf, mapWithConcurrency, requestConcurrency } from './concurrency'
import type { BuildNetwork } from './default-endpoints'
import {
  ChainError,
  ChainRequestError,
  defaultFetcher,
  defaultRetryDelaysMilliseconds,
  defaultTimeoutMilliseconds,
  type Fetcher,
  parseAnswer,
  readTextWithRetries,
  requestText,
  type TrackChainRead,
  untrackedRead,
  withoutTrailingSlashes,
} from './http'
import { checkTipAge } from './stale-tip'

export type EsploraUtxo = {
  txid: string
  vout: number
  value: bigint
  blockHeight: number | null
  blockHash: string | null
}

export type EsploraBlock = {
  id: string
  height: number
  previousBlockHash: string | null // null for the genesis block
  medianTime: number
}

export type EsploraTransaction = {
  txid: string
  isCoinbase: boolean
  blockHeight: number | null
  blockHash: string | null
  blockTime: number | null
  virtualSize: number // with its witness, as it was broadcast
  // what each input spends: the coin's outpoint, null for a coinbase's, its address and its value
  inputs: { outpoint: string | null; address: string | null; value: bigint }[]
  outputs: { address: string | null; value: bigint }[]
}

export type EsploraStats = {
  transactionCount: number
  fundedOutputCount: number
  fundedSum: number
  spentOutputCount: number
  spentSum: number
}

export type EsploraAddressStats = { confirmed: EsploraStats; mempool: EsploraStats }

export type OutputSpender = { txid: string; blockHeight: number | null }

export type EsploraTransactionStatus = {
  confirmed: boolean
  blockHeight: number | null
  blockHash: string | null
}

export type VerifiedTransaction = {
  raw: string
  transaction: ReturnType<typeof readRawTransaction>
}

export type EsploraClient = {
  // the network's tip, refused on mainnet when it is too far behind the clock
  tip(network: BuildNetwork): Promise<EsploraBlock>
  block(hash: string): Promise<EsploraBlock>
  addressStats(address: string): Promise<EsploraAddressStats>
  addressTransactionCount(address: string): Promise<number>
  addressUtxos(address: string): Promise<EsploraUtxo[]>
  // historyLength of them, the mempool's and then the newest in blocks, read historyPageSize at a
  // time, taking from lastRead, this server's last read of the address, what a block's hash fixes
  addressTransactions(
    address: string,
    lastRead?: readonly EsploraTransaction[],
  ): Promise<EsploraTransaction[]>
  // one page of historyPageSize of the address's transactions in blocks, newest first: those
  // after the one named, or the newest when none is. An empty or shorter page ends the history.
  addressChainPage(address: string, after: string | null): Promise<EsploraTransaction[]>
  // one page of historyPageSize of the addresses' merged history, mempool before blocks
  addressesTransactions(addresses: readonly string[]): Promise<EsploraTransaction[]>
  // the addresses among these that a transaction, in a block or the mempool, pays or spends
  usedAddresses(addresses: readonly string[]): Promise<Set<string>>
  // the raw transaction, refused unless it hashes to the txid, so no reader takes the server's word
  transactionHex(txid: string): Promise<string>
  decodedTransaction(txid: string): Promise<ReturnType<typeof readRawTransaction>>
  verifiedTransaction(txid: string): Promise<VerifiedTransaction>
  // tx/<txid>/status answers {"confirmed":false} even for an unknown txid, so callers pair it with
  // decodedTransaction when unconfirmed to prove Esplora holds the transaction.
  transactionStatus(txid: string): Promise<EsploraTransactionStatus>
  // null when Esplora doesn't know the transaction, in a block or its mempool
  transaction(txid: string): Promise<EsploraTransaction | null>
  // by outpoint, the transaction spending each output, or null while it's unspent
  outputSpenders(outpoints: readonly string[]): Promise<Map<string, OutputSpender | null>>
  feeEstimates(): Promise<Record<string, number>>
  // the transaction's txid as the server answers it, refused when it answers anything else, which
  // says nothing of whether the node took the transaction
  broadcast(transactionHex: string): Promise<string>
}

type RawStatus = {
  confirmed?: unknown
  block_height?: unknown
  block_hash?: unknown
  block_time?: unknown
}
type RawBlock = {
  id?: unknown
  height?: unknown
  previousblockhash?: unknown
  mediantime?: unknown
}
type RawUtxo = { txid?: unknown; vout?: unknown; value?: unknown; status?: RawStatus }
type RawStats = {
  tx_count?: unknown
  funded_txo_count?: unknown
  funded_txo_sum?: unknown
  spent_txo_count?: unknown
  spent_txo_sum?: unknown
}
type RawAddress = { chain_stats?: RawStats; mempool_stats?: RawStats }
type RawOutspend = { spent?: unknown; txid?: unknown; status?: RawStatus }
type RawOutput = { scriptpubkey_address?: unknown; value?: unknown }
type RawTransaction = {
  txid?: unknown
  status?: RawStatus
  weight?: unknown
  vin?: { is_coinbase?: unknown; txid?: unknown; vout?: unknown; prevout?: RawOutput | null }[]
  vout?: RawOutput[]
}

export const txidPattern = /^[0-9a-f]{64}$/
// mempool's electrs answers the spends of up to 50 transactions in one request.
export const outspendsBatchSize = 50
// mempool's electrs merges the histories of up to 300 addresses in one request. Batches of 100
// stay well under its body limit and let a large scan window's batches run side by side.
export const addressBatchSize = 100
// How many of an address's transactions a read of its history lists: the mempool's, then the
// newest in blocks.
export const historyLength = 50
// How many transactions one answer holds. Electrs writes each in full, so whoever pays an address
// picks how large its history is as text, and only asking for a few at a time bounds an answer.
export const historyPageSize = 5
const pageQuery = `max_txs=${historyPageSize}`
const blockHashPattern = txidPattern
const tooManyUtxosPattern = /Too many unspent transaction outputs/

// Electrs refuses the coin list of an address whose history ever held more coins
// than its --utxos-limit, so asking again doesn't help.
export class TooManyUtxosError extends ChainRequestError {
  constructor(cause: ChainRequestError) {
    super(cause.message, cause.url, cause.status)
    this.name = 'TooManyUtxosError'
  }
}

export function createEsploraClient(
  baseUrl: string,
  fetcher: Fetcher = defaultFetcher,
  timeoutMilliseconds = defaultTimeoutMilliseconds,
  retryDelaysMilliseconds = defaultRetryDelaysMilliseconds,
  trackRead: TrackChainRead = untrackedRead,
): EsploraClient {
  const trimmedBaseUrl = withoutTrailingSlashes(baseUrl)
  const trackHex: TrackChainRead = (read) => trackRead(read, 'transaction-hex')
  const inFlightTransactions = new Map<string, Promise<VerifiedTransaction>>()

  function readText(path: string, init: RequestInit = {}, track = trackRead): Promise<string> {
    return readTextWithRetries(
      fetcher,
      `${trimmedBaseUrl}/${path}`,
      init,
      timeoutMilliseconds,
      retryDelaysMilliseconds,
      track,
    )
  }

  function verifiedTransaction(txid: string): Promise<VerifiedTransaction> {
    const active = inFlightTransactions.get(txid)

    if (active) return active

    const reading = (async () => {
      const raw = (await readText(`tx/${txid}/hex`, {}, trackHex)).trim()
      const transaction = transactionWithId(raw, txid)

      if (!transaction) throw invalidTransaction(baseUrl)

      return { raw, transaction }
    })().finally(() => {
      inFlightTransactions.delete(txid)
    })

    inFlightTransactions.set(txid, reading)

    return reading
  }

  async function getJson<Value>(path: string, signal?: AbortSignal): Promise<Value> {
    return parseAnswer<Value>(await readText(path, signal ? { signal } : {}))
  }

  // Sent as plain text, so a web page asks without a CORS preflight. Electrs reads the JSON anyway.
  async function postJson<Value>(
    path: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<Value> {
    const init: RequestInit = {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    }

    return parseAnswer<Value>(await readText(path, init))
  }

  function invalidBlock(): ChainError {
    return new ChainError(`Esplora returned an invalid block from ${baseUrl}`)
  }

  function blockOf(raw: RawBlock | null | undefined): EsploraBlock {
    const previous = raw?.previousblockhash ?? null

    if (
      typeof raw?.id !== 'string' ||
      !blockHashPattern.test(raw.id) ||
      !isCount(raw.height) ||
      !isCount(raw.mediantime) ||
      (previous !== null && (typeof previous !== 'string' || !blockHashPattern.test(previous)))
    ) {
      throw invalidBlock()
    }

    return {
      id: raw.id,
      height: raw.height,
      previousBlockHash: previous,
      medianTime: raw.mediantime,
    }
  }

  async function block(hash: string): Promise<EsploraBlock> {
    const read = blockOf(await getJson<RawBlock | null>(`block/${hash}`))

    if (read.id !== hash) throw invalidBlock()

    return read
  }

  async function addressStats(address: string): Promise<EsploraAddressStats> {
    const raw = await getJson<RawAddress | null>(`address/${address}`)

    return {
      confirmed: toStats(raw?.chain_stats, baseUrl),
      mempool: toStats(raw?.mempool_stats, baseUrl),
    }
  }

  async function transactionsAt(path: string): Promise<EsploraTransaction[]> {
    return toTransactionList(await getJson<unknown>(path), baseUrl)
  }

  // Electrs lists the mempool's transactions, as they arrived, then the chain's, newest first. A
  // page asked after an unconfirmed transaction that lists none of the mempool's is empty, when
  // that transaction is the mempool's last, or holds the chain's after that transaction, once a
  // block confirmed it. Either way the chain's are then asked from the top. A page after a
  // confirmed transaction is asked of the chain alone: for a moment after each block electrs still
  // holds the block's transactions in its mempool, and asked after one it finds there it lists the
  // chain from the top again.
  async function pageAfter(
    route: string,
    last: EsploraTransaction | undefined,
  ): Promise<EsploraTransaction[]> {
    if (last === undefined) return transactionsAt(`${route}?${pageQuery}`)
    if (last.blockHash !== null) return transactionsAt(`${route}/chain/${last.txid}?${pageQuery}`)

    const page = await transactionsAt(`${route}?${pageQuery}&after_txid=${last.txid}`)

    if (page.some(({ blockHash }) => blockHash === null)) return page

    return transactionsAt(`${route}/chain?${pageQuery}`)
  }

  // Each page is asked after the last transaction listed. Electrs refuses to read on from an
  // unconfirmed one it no longer knows, and whoever pays the address can replace a transaction of
  // theirs at any time, so such a one is dropped and the read goes on from the one before it, for
  // as many as a read lists. One listed again, as when it confirms between two pages, is kept
  // where it was last listed. A page that lists nothing new and confirms nothing ends the read, as
  // from a server that ignores what a page is asked after.
  // After a full page, the last read's chain run after the page's last transaction is taken
  // instead of asked for, and the read goes on from its end.
  async function addressTransactions(
    address: string,
    lastRead: readonly EsploraTransaction[] = [],
  ): Promise<EsploraTransaction[]> {
    const route = `address/${address}/txs`
    const chainRun = chainRunOf(lastRead)
    const listed = new Map<string, EsploraTransaction>()
    const confirmed = new Set<string>()
    let last: EsploraTransaction | undefined
    const list = (transaction: EsploraTransaction) => {
      listed.delete(transaction.txid)
      listed.set(transaction.txid, transaction)
      last = transaction

      if (transaction.blockHash !== null) confirmed.add(transaction.txid)
    }
    let dropped = 0

    for (;;) {
      let page: EsploraTransaction[]

      try {
        page = await pageAfter(route, last)
      } catch (error) {
        if (last === undefined || !isUnknownTransaction(error) || dropped === historyLength) {
          throw error
        }

        listed.delete(last.txid)
        last = lastMapValue(listed)
        dropped += 1
        continue
      }

      const before = listed.size + confirmed.size

      for (const transaction of page) list(transaction)

      if (page.length < historyPageSize) break

      for (const transaction of chainAfter(chainRun, page.at(-1))) list(transaction)

      if (listed.size + confirmed.size === before || listed.size >= historyLength) break
    }

    return [...listed.values()].slice(0, historyLength)
  }

  // The chain's route lists only what blocks hold, so an unconfirmed transaction there is an answer
  // to something else.
  async function addressChainPage(
    address: string,
    after: string | null,
  ): Promise<EsploraTransaction[]> {
    const route = `address/${address}/txs/chain`
    const page = await transactionsAt(
      `${after === null ? route : `${route}/${after}`}?${pageQuery}`,
    )

    if (page.some(({ blockHash }) => blockHash === null)) {
      throw new ChainError(
        `Esplora returned an invalid page of an address's history from ${baseUrl}`,
      )
    }

    return page
  }

  async function addressesTransactions(
    addresses: readonly string[],
    signal?: AbortSignal,
  ): Promise<EsploraTransaction[]> {
    return toTransactionList(
      await postJson<unknown>(`addresses/txs?${pageQuery}`, addresses, signal),
      baseUrl,
    )
  }

  // An empty page means no transaction touches any address still asked about. Otherwise each asked
  // address the page touches is used, and only the others are asked about again, so an address
  // with a long history never makes the scan page, whatever page size the server keeps.
  async function usedInBatch(batch: readonly string[], signal?: AbortSignal): Promise<string[]> {
    const used: string[] = []
    const unresolved = new Set(batch)

    while (unresolved.size > 0) {
      const transactions = await addressesTransactions([...unresolved], signal)

      if (transactions.length === 0) return used

      const before = used.length

      for (const { inputs, outputs } of transactions) {
        for (const { address } of inputs) {
          if (address !== null && unresolved.delete(address)) used.push(address)
        }
        for (const { address } of outputs) {
          if (address !== null && unresolved.delete(address)) used.push(address)
        }
      }

      if (used.length === before) {
        throw new ChainError(`Esplora returned transactions of other addresses from ${baseUrl}`)
      }
    }

    return used
  }

  return {
    // Electrs lists its newest blocks, the tip first, each as `block/:hash` answers it, so the tip
    // takes one request.
    async tip(network) {
      const newest = await getJson<RawBlock[] | null>('blocks')

      if (!Array.isArray(newest)) throw invalidBlock()

      const tip = blockOf(newest[0])

      checkTipAge(tip, network, baseUrl)

      return tip
    },

    block,

    addressStats,

    async addressTransactionCount(address) {
      return transactionCountOf(await addressStats(address))
    },

    async addressUtxos(address) {
      const utxos = await getJson<unknown>(`address/${address}/utxo`).catch((error: unknown) => {
        throw isTooManyUtxos(error) ? new TooManyUtxosError(error) : error
      })

      if (!Array.isArray(utxos))
        throw new ChainError(`Esplora returned an invalid coin list from ${baseUrl}`)

      const coins: EsploraUtxo[] = []
      const seen = new Set<string>()

      for (const rawUtxo of utxos as RawUtxo[]) {
        const coin = toCoin(rawUtxo, baseUrl)
        const point = outpointOf(coin)

        if (seen.has(point)) {
          throw new ChainError(`Esplora returned a coin twice from ${baseUrl}`)
        }

        seen.add(point)
        coins.push(coin)
      }

      return coins
    },

    addressTransactions,
    addressChainPage,

    addressesTransactions,

    async usedAddresses(addresses) {
      const batches = await mapWithConcurrency(
        chunksOf([...new Set(addresses)], addressBatchSize),
        requestConcurrency,
        usedInBatch,
      )

      return new Set(batches.flat())
    },

    async transactionHex(txid) {
      return (await verifiedTransaction(txid)).raw
    },

    async decodedTransaction(txid) {
      return (await verifiedTransaction(txid)).transaction
    },

    verifiedTransaction,

    async transactionStatus(txid) {
      const status = await getJson<RawStatus | null>(`tx/${txid}/status`)

      if (typeof status !== 'object' || status === null) throw invalidTransaction(baseUrl)

      return statusOf(status, baseUrl)
    },

    // tx/<txid>/status answers for a transaction Esplora never saw, so the whole one is read.
    async transaction(txid) {
      const transaction = await getJson<RawTransaction | null>(`tx/${txid}`).catch(
        (error: unknown) => {
          if (error instanceof ChainRequestError && error.status === 404) return null

          throw error
        },
      )

      if (transaction === null) return null
      if (transaction?.txid !== txid) throw invalidTransaction(baseUrl)

      return toTransaction(transaction, baseUrl)
    },

    async outputSpenders(outpoints) {
      if (outpoints.length === 0) return new Map()

      const parsed = outpoints.map(parseOutpoint)
      const txidSet = new Set<string>()

      for (const { txid } of parsed) txidSet.add(txid)

      const answers = await mapWithConcurrency(
        chunksOf([...txidSet], outspendsBatchSize),
        requestConcurrency,
        async (batch, signal) => {
          const raw = await getJson<unknown>(`txs/outspends?txids=${batch.join(',')}`, signal)

          if (!Array.isArray(raw) || raw.length !== batch.length || !raw.every(Array.isArray)) {
            throw invalidSpender(baseUrl)
          }

          return batch.map((txid, position) => [txid, raw[position] as RawOutspend[]] as const)
        },
      )
      const spendsByTxid = new Map(answers.flat())
      const result = new Map<string, OutputSpender | null>()

      // An output Esplora doesn't list, of a transaction it doesn't know, is spent by nothing.
      for (let index = 0; index < outpoints.length; index += 1) {
        const { txid, vout } = parsed[index] as { txid: string; vout: number }
        const raw = spendsByTxid.get(txid)?.[vout]

        result.set(outpoints[index] as string, raw === undefined ? null : toSpender(raw, baseUrl))
      }

      return result
    },

    async feeEstimates() {
      const raw = await getJson<unknown>('fee-estimates')

      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new ChainError(`Esplora returned invalid fee estimates from ${baseUrl}`)
      }

      for (const rate of Object.values(raw)) {
        if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) {
          throw new ChainError(`Esplora returned invalid fee estimates from ${baseUrl}`)
        }
      }

      return raw as Record<string, number>
    },

    async broadcast(transactionHex) {
      const answer = await requestText(
        fetcher,
        `${trimmedBaseUrl}/tx`,
        { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: transactionHex },
        timeoutMilliseconds,
      )
      const txid = answer.trim()

      if (!txidPattern.test(txid) || !transactionWithId(transactionHex, txid)) {
        throw new ChainError(
          `Esplora answered a broadcast without the transaction's ID from ${baseUrl}`,
        )
      }

      return txid
    },
  }
}

export function transactionCountOf({ confirmed, mempool }: EsploraAddressStats): number {
  return confirmed.transactionCount + mempool.transactionCount
}

function isTooManyUtxos(error: unknown): error is ChainRequestError {
  return (
    error instanceof ChainRequestError &&
    error.status === 400 &&
    tooManyUtxosPattern.test(error.message)
  )
}

// Electrs's answer to an `after_txid` it knows neither in the mempool nor in a block.
function isUnknownTransaction(error: unknown): boolean {
  return error instanceof ChainRequestError && error.status === 422
}

// A read's transactions after its last unconfirmed one. Its pages listed them from the chain, each
// right after the one before, since everything a read lists before its first confirmed one is
// unconfirmed and a transaction listed again moves to the end.
function chainRunOf(read: readonly EsploraTransaction[]): readonly EsploraTransaction[] {
  return read.slice(read.findLastIndex(({ blockHash }) => blockHash === null) + 1)
}

// Electrs lists the chain's transactions by block, newest first, and within a block by position,
// so a block's hash fixes what it lists after a transaction of that block: a new block only adds
// above. What the chain run listed after the transaction, in the same block, it lists after it now.
function chainAfter(
  chainRun: readonly EsploraTransaction[],
  transaction: EsploraTransaction | undefined,
): readonly EsploraTransaction[] {
  const position = chainRun.findIndex(
    ({ txid, blockHash }) => transaction?.txid === txid && transaction.blockHash === blockHash,
  )

  return position === -1 ? [] : chainRun.slice(position + 1)
}

function lastMapValue<Value>(map: Map<string, Value>): Value | undefined {
  let last: Value | undefined

  for (const value of map.values()) last = value

  return last
}

function invalidStats(baseUrl: string): ChainError {
  return new ChainError(`Esplora returned invalid address stats from ${baseUrl}`)
}

function statCount(value: unknown, baseUrl: string): number {
  if (isCount(value)) return value

  throw invalidStats(baseUrl)
}

// A missing or negative count would read as an unused address and drop its coins.
function toStats(raw: RawStats | undefined, baseUrl: string): EsploraStats {
  if (typeof raw !== 'object' || raw === null) throw invalidStats(baseUrl)

  return {
    transactionCount: statCount(raw.tx_count, baseUrl),
    fundedOutputCount: statCount(raw.funded_txo_count, baseUrl),
    fundedSum: statCount(raw.funded_txo_sum, baseUrl),
    spentOutputCount: statCount(raw.spent_txo_count, baseUrl),
    spentSum: statCount(raw.spent_txo_sum, baseUrl),
  }
}

// Everything a coin or transaction carries is checked here, so nothing above reads a confirmed coin
// at no height, a negative amount or a missing previous output as data.
function toCoin(raw: RawUtxo, baseUrl: string): EsploraUtxo {
  if (typeof raw !== 'object' || raw === null) throw invalidCoin(baseUrl)

  const { txid, vout, value, status } = raw

  if (typeof txid !== 'string' || !txidPattern.test(txid)) throw invalidCoin(baseUrl)
  if (!isCount(vout) || !isCount(value)) throw invalidCoin(baseUrl)

  const { blockHeight, blockHash } = statusOf(status, baseUrl)

  return {
    txid,
    vout,
    value: BigInt(value),
    blockHeight,
    blockHash,
  }
}

function toTransactionList(raw: unknown, baseUrl: string): EsploraTransaction[] {
  if (!Array.isArray(raw)) {
    throw new ChainError(`Esplora returned an invalid transaction list from ${baseUrl}`)
  }

  return raw.map((transaction: RawTransaction) => toTransaction(transaction, baseUrl))
}

function toTransaction(raw: RawTransaction, baseUrl: string): EsploraTransaction {
  if (typeof raw !== 'object' || raw === null) throw invalidTransaction(baseUrl)

  const { txid, status, weight, vin, vout } = raw

  if (typeof txid !== 'string' || !txidPattern.test(txid)) throw invalidTransaction(baseUrl)
  if (!isCount(weight) || weight === 0) throw invalidTransaction(baseUrl)
  if (!Array.isArray(vin) || !Array.isArray(vout)) throw invalidTransaction(baseUrl)

  const isCoinbase = vin[0]?.is_coinbase === true
  const { confirmed, blockHeight, blockHash } = statusOf(status, baseUrl)
  const blockTime = confirmed ? status?.block_time : null

  if (blockTime !== undefined && blockTime !== null && !isCount(blockTime)) {
    throw invalidTransaction(baseUrl)
  }

  return {
    txid,
    isCoinbase,
    blockHeight,
    blockHash,
    blockTime: blockTime ?? null,
    virtualSize: virtualSizeOf(weight),
    inputs: vin.map((input) =>
      isCoinbase
        ? { outpoint: null, address: null, value: 0n }
        : { outpoint: spentOutpoint(input, baseUrl), ...outputOf(input?.prevout, baseUrl) },
    ),
    outputs: vout.map((output) => outputOf(output, baseUrl)),
  }
}

function spentOutpoint(
  raw: { txid?: unknown; vout?: unknown } | null | undefined,
  baseUrl: string,
): string {
  const { txid, vout } = raw ?? {}

  if (typeof txid !== 'string' || !txidPattern.test(txid) || !isCount(vout)) {
    throw invalidTransaction(baseUrl)
  }

  return outpointOf({ txid, vout })
}

function outputOf(
  raw: RawOutput | null | undefined,
  baseUrl: string,
): { address: string | null; value: bigint } {
  if (typeof raw !== 'object' || raw === null || !isCount(raw.value)) {
    throw invalidTransaction(baseUrl)
  }

  const address = raw.scriptpubkey_address ?? null

  if (address !== null && typeof address !== 'string') throw invalidTransaction(baseUrl)

  return { address, value: BigInt(raw.value) }
}

function transactionWithId(raw: string, txid: string) {
  try {
    const transaction = readRawTransaction(raw)

    return transaction.id === txid ? transaction : null
  } catch {
    return null
  }
}

function invalidTransaction(baseUrl: string): Error {
  return new ChainError(`Esplora returned an invalid transaction from ${baseUrl}`)
}

function isConfirmed(status: RawStatus | undefined, baseUrl: string): boolean {
  if (typeof status?.confirmed !== 'boolean') {
    throw new ChainError(
      `Esplora returned an answer without its confirmation status from ${baseUrl}`,
    )
  }

  return status.confirmed
}

function statusOf(status: RawStatus | undefined, baseUrl: string): EsploraTransactionStatus {
  if (!isConfirmed(status, baseUrl)) {
    return { confirmed: false, blockHeight: null, blockHash: null }
  }
  if (!isCount(status?.block_height)) {
    throw new ChainError(
      `Esplora returned a confirmed answer without its block height from ${baseUrl}`,
    )
  }
  if (typeof status?.block_hash !== 'string' || !blockHashPattern.test(status.block_hash)) {
    throw new ChainError(
      `Esplora returned a confirmed answer without its block hash from ${baseUrl}`,
    )
  }

  return { confirmed: true, blockHeight: status.block_height, blockHash: status.block_hash }
}

function parseOutpoint(outpoint: string): { txid: string; vout: number } {
  const separator = outpoint.indexOf(':')
  const txid = separator === -1 ? outpoint : outpoint.slice(0, separator)

  if (separator === -1 || !txidPattern.test(txid)) throw new Error(`${outpoint} is not an outpoint`)

  const rest = outpoint.slice(separator + 1)
  const nextSeparator = rest.indexOf(':')
  const indexText = nextSeparator === -1 ? rest : rest.slice(0, nextSeparator)

  return { txid, vout: /^\d+$/.test(indexText) ? Number(indexText) : Number.NaN }
}

function toSpender(raw: RawOutspend, baseUrl: string): OutputSpender | null {
  if (raw?.spent === false) return null
  if (raw?.spent !== true || typeof raw.txid !== 'string' || !txidPattern.test(raw.txid)) {
    throw invalidSpender(baseUrl)
  }

  return { txid: raw.txid, blockHeight: raw.status ? heightOf(raw.status, baseUrl) : null }
}

function invalidSpender(baseUrl: string): Error {
  return new ChainError(`Esplora returned an invalid spender from ${baseUrl}`)
}

function heightOf(status: RawStatus | undefined, baseUrl: string): number | null {
  if (!isConfirmed(status, baseUrl)) return null
  if (!isCount(status?.block_height)) {
    throw new ChainError(
      `Esplora returned a confirmed answer without its block height from ${baseUrl}`,
    )
  }

  return status.block_height
}

function invalidCoin(baseUrl: string): Error {
  return new ChainError(`Esplora returned an invalid coin from ${baseUrl}`)
}
