import {
  defaultTimeoutMilliseconds,
  fetchWithoutRedirects,
  isCollectionFloor,
  isCollectionSlug,
  joinUrl,
  mergeSignals,
  parsedObject,
  readAnswer,
} from '@saffron/chain'

// The market floors and sales are read from: ord.net's API, with a key of Saffron's own.
export const marketApiUrl = 'https://ord.net/api/v1'
export const maximumFloorSlugs = 100
// The market allows 30 reads a minute; a round of reads stays under it.
export const maximumMarketReadsPerRound = 25
export const salesPageSize = 100

// `soldAt` is in Unix seconds. A sale of an inscription in no collection the list could name has
// no slug.
export type Sale = { saleId: string; slug: string | null; soldAt: number }

export type SalesPage = { sales: Sale[]; nextCursor: string | null }

const maximumMarketAnswerBytes = 2 * 1024 * 1024
const maximumSaleIdLength = 128

// The floor of each of up to 100 collections, in SATS: null for one with nothing listed, and for
// one the market doesn't know, which it leaves out of its answer.
export async function floorsOf(
  marketUrl: string,
  apiKey: string,
  slugs: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, number | null>> {
  const path = `collection-stats/floors?slugs=${slugs.join(',')}`
  const { success, data } = await marketAnswer(marketUrl, apiKey, path, signal)
  const floors = new Map<string, number | null>(slugs.map((slug) => [slug, null]))

  if (success !== true || !Array.isArray(data)) throw invalidAnswer('floors')

  for (const entry of data as { slug?: unknown; floor?: unknown }[]) {
    const { slug, floor } = entry ?? {}

    if (typeof slug !== 'string' || !floors.has(slug)) throw invalidAnswer('floors')
    if (!isCollectionFloor(floor)) throw invalidAnswer('floors')

    floors.set(slug, floor)
  }

  return floors
}

// A page of every sale the market knows, newest first, from the start or from where a page ended.
export async function salesPage(
  marketUrl: string,
  apiKey: string,
  cursor: string | null,
): Promise<SalesPage> {
  const after = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`
  const { sales, pagination } = await marketAnswer(
    marketUrl,
    apiKey,
    `sales?limit=${salesPageSize}${after}`,
  )
  const { hasNext, nextCursor } = (pagination ?? {}) as { hasNext?: unknown; nextCursor?: unknown }

  if (!Array.isArray(sales) || sales.length > salesPageSize) throw invalidAnswer('sales')
  if (typeof hasNext !== 'boolean') throw invalidAnswer('sales')
  if (hasNext && (typeof nextCursor !== 'string' || nextCursor === '')) throw invalidAnswer('sales')

  return {
    sales: sales.map(saleOf),
    nextCursor: hasNext ? (nextCursor as string) : null,
  }
}

// The feed holds every sale the market knows, so a sale may be of an inscription in no collection,
// or in one whose slug the list could never hold. Either counts for no collection. A collection
// described any other way refuses the page, since every sale would then count for none.
function saleOf(entry: unknown): Sale {
  const { saleId, collection, soldAt } = (entry ?? {}) as Record<string, unknown>
  const slug = collection === undefined || collection === null ? null : slugOf(collection)
  const soldAtMilliseconds = typeof soldAt === 'string' ? Date.parse(soldAt) : Number.NaN

  if (typeof saleId !== 'string' || saleId === '' || saleId.length > maximumSaleIdLength) {
    throw invalidAnswer('sales')
  }
  if (Number.isNaN(soldAtMilliseconds)) throw invalidAnswer('sales')

  return {
    saleId,
    slug: isCollectionSlug(slug) ? slug : null,
    soldAt: Math.floor(soldAtMilliseconds / 1_000),
  }
}

function slugOf(collection: unknown): string | null {
  const { slug } = (typeof collection === 'object' ? collection : {}) as { slug?: unknown }

  if (slug !== null && typeof slug !== 'string') throw invalidAnswer('sales')

  return slug
}

// An error here names the path asked, never the key.
async function marketAnswer(
  marketUrl: string,
  apiKey: string,
  path: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const url = joinUrl(marketUrl, path)
  const response = await fetchWithoutRedirects(url, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
    signal: mergeSignals(signal, AbortSignal.timeout(defaultTimeoutMilliseconds)),
  })

  if (!response.ok) throw new MarketError(response.status, path)

  const answer = parsedObject(await readAnswer(response, url, maximumMarketAnswerBytes))

  if (!answer) throw invalidAnswer(path)

  return answer
}

export class MarketError extends Error {
  readonly status: number

  constructor(status: number, path: string) {
    super(`The market returned HTTP ${status} for ${path.split('?')[0]}`)
    this.status = status
  }
}

function invalidAnswer(what: string): Error {
  return new Error(`The market returned invalid ${what.split('?')[0]}`)
}
