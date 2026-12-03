import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// What the API reads, as far as it reads it: the curated list on GitHub, the galleries on ord and
// the market's floors and sales. Each behaves as the real one does where the API depends on it.

// `collection` is what the market says of the inscription's collection, when not the usual.
export type FakeSale = { saleId: string; slug: string | null; soldAt: number; collection?: unknown }

export type FakeUpstreams = {
  collectionsUrl: string
  ordUrl: string
  marketUrl: string
  apiKey: string
  list: {
    // The list as it is served: collections, or any text for one that is malformed.
    set(list: unknown[] | string): void
    downloads(): number
    unchanged(): number
  }
  ord: {
    // The items ord lists for a gallery. One never set answers 404, as a gallery that isn't one.
    setGallery(id: string, items: string[]): void
    removeGallery(id: string): void
    reads(id: string): number
  }
  market: {
    setFloor(slug: string, floor: number | null): void
    // A sale that many seconds ago, of an inscription in this collection or in none.
    addSale(slug: string | null, secondsAgo?: number): FakeSale
    // A sale whose collection the market describes this way, whatever it is.
    addSaleDescribed(collection: unknown, secondsAgo?: number): FakeSale
    // Drops a sale, as when the market stops taking a cursor that names it.
    removeSale(saleId: string): void
    setDown(down: boolean): void
    reads(path: 'sales' | 'floors'): number
    refusals(status: 401 | 429): number
    // The slugs of each floors request, in the order asked.
    floorRequests(): string[][]
  }
  close(): Promise<void>
}

export const marketReadsPerWindow = 30
// Where `serve-fakes.ts` serves these for a local regtest API, and the key that API sends. The key
// opens nothing but this fake.
export const localFakesPort = 8790
export const localFakesApiKey = 'saffron-local-fakes'

// What an end-to-end spec sets with PUT /control.
export type FakeControl = {
  list?: unknown[]
  floors?: Record<string, number | null>
  sales?: { slug: string | null; secondsAgo?: number }[]
}
const maximumFloorSlugs = 100
const maximumSalesPage = 100

export async function startFakeUpstreams(
  options: {
    port?: number
    apiKey?: string
    marketWindowMilliseconds?: number
    control?: boolean
  } = {},
): Promise<FakeUpstreams> {
  const apiKey = options.apiKey ?? `test-key-${randomBytes(16).toString('hex')}`
  // A sale's ID is its own for good, as the market's are: an API that kept its sales through a
  // restart of this fake must not take a new sale for one it holds.
  const saleIdPrefix = randomBytes(4).toString('hex')
  const marketWindowMilliseconds = options.marketWindowMilliseconds ?? 60_000
  const galleries = new Map<string, string[]>()
  const galleryReads = new Map<string, number>()
  const floors = new Map<string, number | null>()
  const sales: FakeSale[] = []
  const marketReads = { sales: 0, floors: 0 }
  const refusals = { 401: 0, 429: 0 }
  const floorRequests: string[][] = []
  let listText = '[]'
  let listDownloads = 0
  let listUnchanged = 0
  let marketDown = false
  let windowStart = 0
  let windowReads = 0
  let nextSale = 0

  function serveList(request: IncomingMessage, response: ServerResponse): void {
    const etag = `"${createHash('sha256').update(listText).digest('hex')}"`

    if (request.headers['if-none-match'] === etag) {
      listUnchanged += 1
      response.writeHead(304, { ETag: etag }).end()
      return
    }

    listDownloads += 1
    response
      .writeHead(200, { 'Content-Type': 'text/plain', ETag: etag, 'Cache-Control': 'max-age=300' })
      .end(listText)
  }

  function serveInscription(id: string, response: ServerResponse): void {
    const items = galleries.get(id)

    galleryReads.set(id, (galleryReads.get(id) ?? 0) + 1)

    if (!items) {
      response.writeHead(404).end(`inscription ${id} not found`)
      return
    }

    json(response, 200, {
      id,
      number: 0,
      parents: [],
      properties: {
        attributes: { title: null, traits: {} },
        gallery: items.map((item, position) => ({
          id: item,
          attributes: { title: `Item #${position + 1}`, traits: {} },
        })),
      },
    })
  }

  // Every read needs the key, and only so many are allowed in each fixed window.
  function refusal(request: IncomingMessage): { status: 401 | 429 | 500; error: string } | null {
    if (request.headers.authorization !== `Bearer ${apiKey}`) {
      return { status: 401, error: 'Bearer session token required' }
    }
    if (marketDown) return { status: 500, error: 'Internal server error' }

    const now = Date.now()

    if (now - windowStart >= marketWindowMilliseconds) {
      windowStart = now
      windowReads = 0
    }

    windowReads += 1

    return windowReads > marketReadsPerWindow ? { status: 429, error: 'Too many requests' } : null
  }

  function serveFloors(url: URL, response: ServerResponse): void {
    const slugs = (url.searchParams.get('slugs') ?? '').split(',').filter(Boolean)

    if (slugs.length === 0 || slugs.length > maximumFloorSlugs) {
      json(response, 400, { error: 'Invalid request' })
      return
    }

    marketReads.floors += 1
    floorRequests.push(slugs)
    json(response, 200, {
      success: true,
      // A slug the market doesn't know is left out.
      data: slugs
        .filter((slug) => floors.has(slug))
        .map((slug) => ({
          slug,
          floor: floors.get(slug) ?? null,
          listedCount: floors.get(slug) === null ? 0 : 3,
          ownerCount: 10,
          oneDayChange: null,
          sevenDayChange: null,
          timestamp: new Date().toISOString(),
        })),
    })
  }

  // Newest first. A cursor names the last sale of the page before, and one that names no sale is
  // refused.
  function serveSales(url: URL, response: ServerResponse): void {
    const limit = Number(url.searchParams.get('limit') ?? 50)
    const cursor = url.searchParams.get('cursor')
    const newestFirst = [...sales].sort((one, other) => other.soldAt - one.soldAt)
    const after = cursor === null ? -1 : newestFirst.findIndex((sale) => sale.saleId === cursor)

    if (!(limit >= 1 && limit <= maximumSalesPage) || (cursor !== null && after === -1)) {
      json(response, 400, { error: 'Invalid request' })
      return
    }

    const page = newestFirst.slice(after + 1, after + 1 + limit)
    const hasNext = after + 1 + limit < newestFirst.length

    marketReads.sales += 1
    json(response, 200, {
      sales: page.map((sale) => ({
        saleId: sale.saleId,
        saleType: 'internal',
        txid: 'ab'.repeat(32),
        inscriptionId: `${'cd'.repeat(32)}i0`,
        inscriptionNumber: '1',
        inscriptionName: 'Inscription #1',
        collection:
          'collection' in sale
            ? sale.collection
            : {
                slug: sale.slug,
                name: sale.slug,
                kind: sale.slug === null ? null : 'gallery',
                verificationStatus: sale.slug === null ? null : 'verified',
              },
        sellerAddress: null,
        buyerAddress: null,
        priceSats: 10_000,
        price: 0.0001,
        priceUsd: null,
        soldAt: new Date(sale.soldAt * 1_000).toISOString(),
        blockHeight: 800_000,
      })),
      pagination: {
        pageSize: page.length,
        hasNext,
        nextCursor: hasNext ? (page.at(-1)?.saleId ?? null) : null,
      },
    })
  }

  function addSale(slug: string | null, secondsAgo = 60): FakeSale {
    const sale = {
      saleId: `${saleIdPrefix}-${nextSale}`,
      slug,
      soldAt: Math.floor(Date.now() / 1_000) - secondsAgo,
    }

    nextSale += 1
    sales.push(sale)

    return sale
  }

  function addSaleDescribed(collection: unknown, secondsAgo?: number): FakeSale {
    return Object.assign(addSale(null, secondsAgo), { collection })
  }

  async function control(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []

    for await (const chunk of request) chunks.push(chunk as Buffer)

    const {
      list,
      floors: newFloors,
      sales: newSales,
    } = JSON.parse(Buffer.concat(chunks).toString()) as FakeControl

    if (list) listText = JSON.stringify(list)

    for (const [slug, floor] of Object.entries(newFloors ?? {})) floors.set(slug, floor)
    for (const sale of newSales ?? []) addSale(sale.slug, sale.secondsAgo)

    response.writeHead(204).end()
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fake')
    const [, upstream, ...rest] = url.pathname.split('/')
    const path = rest.join('/')

    if (options.control && upstream === 'control' && request.method === 'PUT') {
      void control(request, response)
      return
    }

    if (upstream === 'list' && path === 'collections.json') {
      serveList(request, response)
      return
    }

    if (upstream === 'ord' && rest[0] === 'inscription') {
      serveInscription(rest[1] ?? '', response)
      return
    }

    if (upstream !== 'market' || !['sales', 'collection-stats/floors'].includes(path)) {
      response.writeHead(404).end('Not found')
      return
    }

    const refused = refusal(request)

    if (refused) {
      if (refused.status !== 500) refusals[refused.status] += 1

      json(response, refused.status, { error: refused.error })
      return
    }

    if (path === 'sales') serveSales(url, response)
    else serveFloors(url, response)
  })

  await new Promise<void>((listening) => server.listen(options.port ?? 0, '127.0.0.1', listening))

  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    collectionsUrl: `${origin}/list/collections.json`,
    ordUrl: `${origin}/ord`,
    marketUrl: `${origin}/market`,
    apiKey,
    list: {
      set(list) {
        listText = typeof list === 'string' ? list : JSON.stringify(list)
      },
      downloads: () => listDownloads,
      unchanged: () => listUnchanged,
    },
    ord: {
      setGallery(id, items) {
        galleries.set(id, items)
      },
      removeGallery(id) {
        galleries.delete(id)
      },
      reads: (id) => galleryReads.get(id) ?? 0,
    },
    market: {
      setFloor(slug, floor) {
        floors.set(slug, floor)
      },
      addSale,
      addSaleDescribed,
      removeSale(saleId) {
        sales.splice(
          sales.findIndex((sale) => sale.saleId === saleId),
          1,
        )
      },
      setDown(down) {
        marketDown = down
      },
      reads: (path) => marketReads[path],
      refusals: (status) => refusals[status],
      floorRequests: () => floorRequests,
    },
    close: () => new Promise<void>((closed) => server.close(() => closed())),
  }
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
}
