import { type CoinAssets, isCount, outpointOf } from '@saffron/core'
import { chunksOf, mapWithConcurrency, requestConcurrency } from './concurrency'
import {
  ChainError,
  defaultFetcher,
  defaultTimeoutMilliseconds,
  type Fetcher,
  joinUrl,
  mergeSignals,
  parseAnswer,
  requestText,
  type TrackChainRead,
  untrackedRead,
  withoutTrailingSlashes,
} from './http'

export type OrdStatus = {
  chain: string
  height: number | null
  inscriptionIndex: boolean
  satIndex: boolean
}

export const ordWithoutInscriptionsMessage = "The ord server isn't indexing inscriptions."

const unconfirmedMarketInputMessage = 'ord could not confirm all assets on an unspent market input.'

// Inscriptions are null when ord runs without their index.
export type OrdOutput = Pick<CoinAssets, 'indexed' | 'hasRunes'> & {
  outpoint: string
  inscriptions: string[] | null
}

export type OrdInscription = {
  id: string
  number: number
  contentType: string | null
  parents: string[]
}

export const inscriptionIdPattern = /^[0-9a-f]{64}i\d+$/

// An inscription may name any number of parents; the first few are kept.
export const maximumParentsKept = 8

export type OrdClient = {
  status(): Promise<OrdStatus>
  outputs(outpoints: string[], marketNetwork?: string): Promise<OrdOutput[]>
  marketFundingOutpoints(outpoints: string[], network: string): Promise<string[]>
  inscriptions(ids: string[]): Promise<OrdInscription[]>
  contentUrl(id: string): string
  previewUrl(id: string): string
}

type RawOrdStatus = {
  chain?: unknown
  height?: unknown
  unrecoverably_reorged?: unknown
  rune_index?: unknown
  inscription_index?: unknown
  sat_index?: unknown
}

type RawOrdOutput = {
  spent?: unknown
  runes?: unknown
  outpoint?: unknown
  indexed?: unknown
  inscriptions?: unknown
}

type RawOrdInscription = {
  id?: unknown
  number?: unknown
  effective_content_type?: unknown
  parents?: unknown
}

const batchSize = 100
const jsonHeaders = { Accept: 'application/json' }
const postJsonHeaders = { ...jsonHeaders, 'Content-Type': 'application/json' }

export function createOrdClient(
  baseUrl: string,
  fetcher: Fetcher = defaultFetcher,
  timeoutMilliseconds = defaultTimeoutMilliseconds,
  trackRead: TrackChainRead = untrackedRead,
): OrdClient {
  const trimmedBaseUrl = withoutTrailingSlashes(baseUrl)
  const previewPrefix = ordPreviewPrefix(baseUrl)

  async function requestJson<Value>(path: string, init: RequestInit): Promise<Value> {
    const url = `${trimmedBaseUrl}/${path}`

    return parseAnswer<Value>(
      await trackRead((signal) => {
        const combined = mergeSignals(init.signal, signal)

        return requestText(
          fetcher,
          url,
          combined ? { ...init, signal: combined } : init,
          timeoutMilliseconds,
        )
      }),
    )
  }

  function getJson<Value>(path: string, signal?: AbortSignal): Promise<Value> {
    return requestJson<Value>(
      path,
      signal ? { headers: jsonHeaders, signal } : { headers: jsonHeaders },
    )
  }

  // One request per 100 items, 6 at a time; ord answers each batch in the order asked.
  async function postBatches<Item>(
    path: string,
    requested: readonly string[],
    read: (batch: unknown[], asked: string[]) => Item[],
    parentSignal?: AbortSignal,
  ): Promise<Item[]> {
    const batches = await mapWithConcurrency(
      chunksOf(requested, batchSize),
      requestConcurrency,
      (asked, batchSignal) => {
        const signal = mergeSignals(parentSignal, batchSignal)

        return requestJson<unknown>(path, {
          method: 'POST',
          headers: postJsonHeaders,
          body: JSON.stringify(asked),
          ...(signal ? { signal } : {}),
        }).then((batch) => {
          if (!Array.isArray(batch) || batch.length !== asked.length) {
            throw new ChainError(`ord returned invalid ${path} from ${baseUrl}`)
          }

          return read(batch, asked)
        })
      },
    )

    return batches.flat()
  }

  function readOutputs<Item>(
    outpoints: string[],
    read: (output: OrdOutput, raw: RawOrdOutput) => Item,
    signal?: AbortSignal,
  ) {
    return postBatches(
      'outputs',
      outpoints,
      (batch, asked) =>
        batch.map((value, position) => {
          const raw = value as RawOrdOutput
          const output = toOutput(raw, baseUrl)

          if (output.outpoint !== asked[position]) throw invalidOutputs(baseUrl)

          return read(output, raw)
        }),
      signal,
    )
  }

  async function marketOutputs(outpoints: string[], network: string) {
    const controller = new AbortController()
    const statusPromise = getJson<RawOrdStatus>('status', controller.signal)
    const outputsPromise = readOutputs(
      outpoints,
      (output, raw) => ({ output, raw }),
      controller.signal,
    )

    // Prevent an unhandled rejection if status fails first while outputs are still in flight.
    outputsPromise.catch(() => undefined)

    let status: RawOrdStatus

    try {
      status = await statusPromise

      if (isObject(status) && status.unrecoverably_reorged === true) {
        throw new ChainError('The ord server reported an unrecoverable chain reorganization.')
      }
      if (!isObject(status) || status.chain !== network || status.inscription_index !== true) {
        throw new ChainError(
          'Market packages require ord on this network with inscription indexing enabled.',
        )
      }
    } catch (error) {
      controller.abort()
      throw error
    }

    return (await outputsPromise).map(({ output, raw }) => {
      if (!output.indexed || raw.spent === true) return null
      if (raw.spent !== false || output.inscriptions === null) {
        throw new ChainError(unconfirmedMarketInputMessage)
      }
      if (status.rune_index === true || raw.runes != null) {
        if (!isObject(raw.runes) || Array.isArray(raw.runes)) {
          throw new ChainError(unconfirmedMarketInputMessage)
        }
        const balances = Object.values(raw.runes)
        if (!balances.every(validRuneBalance)) {
          throw new ChainError(unconfirmedMarketInputMessage)
        }
        const hasRunes = balances.length > 0
        if (hasRunes || status.rune_index === true) output.hasRunes = hasRunes
      }

      return output
    })
  }

  return {
    async status() {
      return parseStatus(await getJson<RawOrdStatus>('status'), baseUrl)
    },

    async outputs(outpoints, marketNetwork) {
      if (marketNetwork === undefined) return readOutputs(outpoints, (output) => output)

      const outputs = await marketOutputs(outpoints, marketNetwork)

      return outputs.map((output) => {
        if (!output) throw new ChainError(unconfirmedMarketInputMessage)
        return output
      })
    },

    async marketFundingOutpoints(outpoints, network) {
      const outputs = await marketOutputs(outpoints, network)

      return outputs.flatMap((output) =>
        output && !output.hasRunes && output.inscriptions?.length === 0 ? [output.outpoint] : [],
      )
    },

    inscriptions(ids) {
      return postBatches('inscriptions', ids, (batch, asked) =>
        batch.map((inscription, position) =>
          toInscription(inscription as RawOrdInscription, asked[position] as string, baseUrl),
        ),
      )
    },

    contentUrl(id) {
      return `${trimmedBaseUrl}/content/${id}`
    },

    previewUrl(id) {
      return `${previewPrefix}${id}`
    },
  }
}

// Where ord serves its preview pages: each is this prefix and an inscription ID.
export function ordPreviewPrefix(baseUrl: string): string {
  return joinUrl(baseUrl, 'preview/')
}

function parseStatus(raw: RawOrdStatus, baseUrl: string): OrdStatus {
  if (!isObject(raw) || typeof raw.chain !== 'string')
    throw new ChainError(`ord returned an invalid status from ${baseUrl}`)

  return {
    chain: raw.chain,
    height: heightOf(raw.height, baseUrl),
    inscriptionIndex: raw.inscription_index === true,
    satIndex: raw.sat_index === true,
  }
}

// ord answers without a height until it has indexed a block.
function heightOf(height: unknown, baseUrl: string): number | null {
  if (height === undefined || height === null) return null
  if (!isCount(height)) throw new ChainError(`ord returned an invalid status from ${baseUrl}`)

  return height
}

function toOutput(output: RawOrdOutput, baseUrl: string): OrdOutput {
  if (!isObject(output)) throw invalidOutputs(baseUrl)

  const { outpoint, indexed, inscriptions = null } = output

  if (typeof outpoint !== 'string' || typeof indexed !== 'boolean') throw invalidOutputs(baseUrl)
  if (inscriptions !== null && !isInscriptionIdList(inscriptions)) throw invalidOutputs(baseUrl)
  if (
    inscriptions !== null &&
    inscriptions.length > 1 &&
    new Set(inscriptions).size !== inscriptions.length
  ) {
    throw invalidOutputs(baseUrl)
  }

  return { outpoint, indexed, inscriptions }
}

export function isInscriptionId(value: unknown): value is string {
  return typeof value === 'string' && inscriptionIdPattern.test(value)
}

function isInscriptionIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isInscriptionId)
}

function invalidOutputs(baseUrl: string): Error {
  return new ChainError(`ord returned invalid outputs from ${baseUrl}`)
}

// The type of the content ord serves for it, a delegate's when the inscription delegates.
function toInscription(raw: RawOrdInscription, id: string, baseUrl: string): OrdInscription {
  if (!isObject(raw)) throw invalidInscription(baseUrl)

  const { number, effective_content_type: contentType, parents } = raw

  if (raw.id !== id || typeof number !== 'number' || !Number.isSafeInteger(number)) {
    throw invalidInscription(baseUrl)
  }
  if (contentType !== null && typeof contentType !== 'string') throw invalidInscription(baseUrl)
  if (!isInscriptionIdList(parents)) throw invalidInscription(baseUrl)

  return { id, number, contentType, parents: parents.slice(0, maximumParentsKept) }
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

// Only presence is shown. A rune amount is a u128 and can exceed JavaScript's safe integer range.
function validRuneBalance(pile: unknown): boolean {
  return (
    isObject(pile) &&
    'amount' in pile &&
    typeof pile.amount === 'number' &&
    Number.isInteger(pile.amount) &&
    pile.amount >= 0
  )
}

function invalidInscription(baseUrl: string): Error {
  return new ChainError(`ord returned an invalid inscription from ${baseUrl}`)
}

const unconfirmedAssets: CoinAssets = { indexed: false, inscriptions: [] }

// ord indexes only blocks, so it is asked only about confirmed coins. Asked about one in the
// mempool, it asks its node, which may already have dropped a replaced transaction that Esplora
// still lists.
export async function readCoinAssets(
  ord: OrdClient,
  coins: readonly { txid: string; vout: number; blockHeight: number | null }[],
  marketNetwork?: string,
): Promise<CoinAssets[]> {
  const confirmed = coins.filter((coin) => coin.blockHeight !== null)
  const answers =
    confirmed.length === 0
      ? []
      : (await ord.outputs(confirmed.map(outpointOf), marketNetwork)).map(coinAssetsOf)
  let next = 0

  return coins.map((coin) => {
    if (coin.blockHeight === null) return unconfirmedAssets

    next += 1

    return answers[next - 1] as CoinAssets
  })
}

// Without its inscription index, ord can't say which coins carry inscriptions.
export function coinAssetsOf(output: OrdOutput): CoinAssets {
  if (output.inscriptions === null) throw new Error(ordWithoutInscriptionsMessage)

  const assets: CoinAssets = { indexed: output.indexed, inscriptions: output.inscriptions }
  if (output.hasRunes !== undefined) assets.hasRunes = output.hasRunes
  return assets
}
