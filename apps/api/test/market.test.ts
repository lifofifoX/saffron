import type { CollectionCatalog } from '@saffron/chain'
import { afterEach, describe, expect, it } from 'vitest'
import { inscriptionId, type RunningApi, startApi, until } from './api'
import { type FakeSale, marketReadsPerWindow } from './fakes'

const day = 24 * 3_600

function parentCollection(slug: string, index: number) {
  return { name: slug, type: 'parent', ids: [inscriptionId(index)], slug }
}

function summaryOf(catalog: CollectionCatalog, slug: string) {
  return catalog.collections.find((collection) => collection.slug === slug)
}

describe('floors and sales', () => {
  let api: RunningApi

  afterEach(() => api.close())

  it('reads the market with its key, and serves each floor and the sales of the last 30 days', async () => {
    api = await startApi({}, ({ list, market }) => {
      list.set([parentCollection('busy', 1), parentCollection('quiet', 2)])
      market.setFloor('busy', 410_000)
      market.setFloor('quiet', null)
      market.addSale('busy', 60)
      market.addSale('busy', 29 * day)
      market.addSale('busy', 31 * day)
      market.addSale('quiet', 45 * day)
      // A sale of an inscription in no collection, and one in a collection the list lacks.
      market.addSale(null, 60)
      market.addSale('unlisted', 60)
    })

    const catalog = await api.catalog()

    expect(catalog.collections).toEqual([
      { slug: 'busy', name: 'busy', floor: 410_000, sales30d: 2 },
      { slug: 'quiet', name: 'quiet', floor: null, sales30d: 0 },
    ])
    expect(api.upstreams.market.refusals(401)).toBe(0)
  })

  // The feed holds every sale the market knows, in collections the list has never heard of too.
  it('counts a sale whose collection is none the list could name as a sale in no collection', async () => {
    api = await startApi({}, ({ list, market }) => {
      list.set([parentCollection('busy', 1)])
      market.setFloor('busy', 1_000)
      market.addSale('busy', 60)

      for (const collection of [null, undefined, { slug: null }, { slug: 'Has.Dots' }]) {
        market.addSaleDescribed(collection, 60)
      }

      market.addSaleDescribed({ slug: 'a'.repeat(65) }, 60)
    })

    expect(summaryOf(await api.catalog(), 'busy')).toMatchObject({ sales30d: 1 })
  })

  // Were the market to describe collections another way, every sale would count for none.
  it('answers nothing while a sale describes its collection in a way it cannot read', async () => {
    api = await startApi({}, ({ list, market }) => {
      list.set([parentCollection('busy', 1)])
      market.addSale('busy', 60)
      market.addSaleDescribed({ slug: 7 }, 60)
    })

    await api.getCatalog()
    await until('the sales read twice', () => api.upstreams.market.reads('sales') > 1)

    expect((await api.getCatalog()).status).toBe(503)
    expect(api.upstreams.market.reads('floors')).toBe(0)
    expect(JSON.stringify(api.server.getLogs())).toContain('The market returned invalid sales')
  })

  it('refuses a floor no collection can have, and keeps the floors it read before', async () => {
    api = await startApi({}, ({ list, market }) => {
      list.set([parentCollection('busy', 1), parentCollection('quiet', 2)])
      market.setFloor('busy', 1_000)
      market.setFloor('quiet', 2_000)
    })

    const first = await api.catalog()
    const { market } = api.upstreams
    const reads = market.reads('floors')

    market.setFloor('busy', 3_000)
    market.setFloor('quiet', 21_000_000 * 100_000_000 + 1)
    await until('two more reads of the floors', () => market.reads('floors') >= reads + 2)

    expect(await (await api.getCatalog()).json()).toEqual(first)
  })

  it('answers nothing while the market refuses its key, and asks once a round', async () => {
    api = await startApi({ vars: { MARKET_API_KEY: 'not the key' } }, ({ list }) => {
      list.set([parentCollection('busy', 1)])
    })

    await api.getCatalog()
    await until('the key refused twice', () => api.upstreams.market.refusals(401) > 1)

    const refusals = api.upstreams.market.refusals(401)

    await new Promise((resolved) => setTimeout(resolved, 500))

    const logs = JSON.stringify(api.server.getLogs())

    expect((await api.getCatalog()).status).toBe(503)
    expect(api.upstreams.market.refusals(401)).toBeLessThanOrEqual(refusals + 1)
    expect(api.upstreams.market.reads('floors')).toBe(0)
    expect(logs).toContain('The market returned HTTP 401 for sales')
    expect(logs).not.toContain('not the key')
  })

  it('asks for floors 100 collections at a time, and takes one the market leaves out as unlisted', async () => {
    const slugs = Array.from({ length: 250 }, (_, index) => `collection-${index}`)

    api = await startApi({}, ({ list, market }) => {
      list.set(slugs.map((slug, index) => parentCollection(slug, index + 1)))

      for (const slug of slugs.slice(1)) market.setFloor(slug, 1_000)
    })

    const catalog = await api.catalog()
    const [first, second, third] = api.upstreams.market.floorRequests()

    expect([first?.length, second?.length, third?.length]).toEqual([100, 100, 50])
    expect(new Set([...(first ?? []), ...(second ?? []), ...(third ?? [])]).size).toBe(250)
    expect(summaryOf(catalog, 'collection-0')).toMatchObject({ floor: null })
    expect(summaryOf(catalog, 'collection-1')).toMatchObject({ floor: 1_000 })
  })

  it('reads a month of sales over several rounds, within what the market allows', async () => {
    api = await startApi({}, ({ list, market }) => {
      list.set([parentCollection('busy', 1)])
      market.setFloor('busy', 1_000)

      for (let sale = 0; sale < 3_000; sale += 1) market.addSale('busy', 60 + sale)
    })

    const catalog = await api.catalog()

    expect(summaryOf(catalog, 'busy')).toMatchObject({ sales30d: 3_000 })
    expect(api.upstreams.market.refusals(429)).toBe(0)
    expect(api.upstreams.market.reads('sales')).toBe(30)
  })

  it('reads only the new sales after that, one page a round', async () => {
    api = await startApi({}, ({ list, market }) => {
      list.set([parentCollection('busy', 1)])
      market.setFloor('busy', 1_000)

      for (let sale = 0; sale < 250; sale += 1) market.addSale('busy', 600 + sale)
    })
    await api.catalog()

    const { market } = api.upstreams
    const before = { sales: market.reads('sales'), floors: market.reads('floors') }

    market.addSale('busy', 30)

    const catalog = await api.catalog((read) => summaryOf(read, 'busy')?.sales30d === 251)

    await until('three more rounds', () => market.reads('floors') >= before.floors + 3)

    const rounds = market.reads('floors') - before.floors
    const pages = market.reads('sales') - before.sales

    expect(before.sales).toBe(3)
    expect(summaryOf(catalog, 'busy')).toMatchObject({ sales30d: 251 })
    expect(Math.abs(pages - rounds)).toBeLessThanOrEqual(1)
  })

  it('keeps serving what it last read, as of then, while the market is down', async () => {
    api = await startApi({}, ({ list, market }) => {
      list.set([parentCollection('busy', 1)])
      market.setFloor('busy', 1_000)
    })
    await api.catalog()

    const { market } = api.upstreams

    market.setDown(true)
    await new Promise((resolved) => setTimeout(resolved, 1_500))

    const down = await api.catalog()

    market.setFloor('busy', 2_000)
    await new Promise((resolved) => setTimeout(resolved, 2_500))

    const stillDown = await api.catalog()

    market.setDown(false)

    const back = await api.catalog((read) => summaryOf(read, 'busy')?.floor === 2_000)

    expect(stillDown).toEqual(down)
    expect(summaryOf(stillDown, 'busy')).toMatchObject({ floor: 1_000 })
    expect(back.asOf).toBeGreaterThan(down.asOf)
    expect(back.version).toBe(down.version)
  })

  it('starts the sales over when the market no longer takes where it stopped', async () => {
    const sales: FakeSale[] = []

    api = await startApi({}, ({ list, market }) => {
      list.set([parentCollection('busy', 1)])
      market.setFloor('busy', 1_000)

      for (let sale = 0; sale < 3_000; sale += 1) sales.push(market.addSale('busy', 60 + sale))
    })

    const { market } = api.upstreams

    // The first round ends on the 2,400th sale, which the second would go on from.
    await api.getCatalog()
    await until('the first round of sales', () => market.reads('sales') === 24)
    market.removeSale(sales[2_399]?.saleId ?? '')

    const catalog = await api.catalog()

    expect(summaryOf(catalog, 'busy')).toMatchObject({ sales30d: 2_999 })
    expect(market.reads('sales')).toBe(24 + 30)
  })

  it('keeps the sales it read when the market refuses the rest of a round', async () => {
    // 30 reads are allowed in each 4 seconds: 24 pages of sales in the first round, and in the
    // second the last 6 and then the floors, which is one read too many.
    api = await startApi({ marketWindowMilliseconds: 4_000 }, ({ list, market }) => {
      list.set([parentCollection('busy', 1)])
      market.setFloor('busy', 1_000)

      for (let sale = 0; sale < 3_000; sale += 1) market.addSale('busy', 60 + sale)
    })

    const catalog = await api.catalog()

    expect(summaryOf(catalog, 'busy')).toMatchObject({ sales30d: 3_000 })
    expect(api.upstreams.market.refusals(429)).toBeGreaterThan(0)
    expect(api.upstreams.market.reads('sales')).toBeLessThan(30 + marketReadsPerWindow / 2)
  })
})
