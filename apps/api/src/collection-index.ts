import { DurableObject } from 'cloudflare:workers'
import { sha256 } from '@noble/hashes/sha2.js'
import {
  type CollectionCatalog,
  type CollectionMembers,
  type CollectionSummary,
  chunksOf,
  defaultTimeoutMilliseconds,
  fetchWithoutRedirects,
  type MemberLookup,
  mapWithConcurrency,
  readAnswer,
} from '@saffron/chain'
import { hex } from '@scure/base'
import { curatedKinds, maximumCuratedListBytes, parseCuratedList } from './catalog'
import { type Env, type Settings, settingsOf } from './env'
import { galleryItemsOf } from './galleries'
import {
  floorsOf,
  MarketError,
  maximumFloorSlugs,
  maximumMarketReadsPerRound,
  type Sale,
  salesPage,
} from './market'
import { membersOf, versionOf } from './membership'
import { countSalesStatement, keptSalesStatement, schema } from './schema'

// How long a sale counts toward `sales30d`.
const salesWindowSeconds = 30 * 24 * 3_600
const galleriesPerRound = 25
const galleryConcurrency = 3
const floorConcurrency = 4
const galleryPaceMilliseconds = 2_000
// A statement's bound text is limited, and an ID is about 70 bytes, so this many are 1.4 MB.
const galleryItemsPerStatement = 20_000
const parentRank = curatedKinds.indexOf('parent')

type StateKey =
  | 'listDueAt'
  | 'listEtag'
  | 'stagedHash'
  | 'appliedHash'
  | 'marketDueAt'
  | 'salesCursor'
  | 'asOf'

// One network's collections: the curated list as last applied, the items of every gallery it
// lists, and each collection's floor and sales as the market last gave them.
//
// A new list is staged first and applied only once every gallery it lists is indexed, in the same
// step that writes fresh floors and sales, so the catalog and the answers about members always
// come from one list. Until the first such step, there is nothing to answer.
export class CollectionIndex extends DurableObject<Env> {
  private roundRunning = false
  private alarmScheduled = false
  private cachedSnapshot: { version: string; asOf: number } | null | undefined = undefined
  private cachedCatalogJson: string | null = null

  constructor(context: DurableObjectState, env: Env) {
    super(context, env)
    this.sql.exec(schema)
  }

  async catalog(): Promise<CollectionCatalog | null> {
    await this.start()

    return this.readCatalog()
  }

  async catalogJson(): Promise<string | null> {
    await this.start()

    if (this.cachedCatalogJson !== null) return this.cachedCatalogJson

    const catalog = this.readCatalog()

    if (!catalog) return null

    this.cachedCatalogJson = JSON.stringify(catalog)

    return this.cachedCatalogJson
  }

  private readCatalog(): CollectionCatalog | null {
    const snapshot = this.snapshot()

    if (!snapshot) return null

    const collections = this.sql
      .exec<CollectionSummary>('SELECT slug, name, floor, sales30d FROM collections ORDER BY slug')
      .toArray()

    return { ...snapshot, collections }
  }

  async members(lookups: MemberLookup[]): Promise<CollectionMembers | null> {
    await this.start()

    const snapshot = this.snapshot()

    if (!snapshot) return null

    return { version: snapshot.version, members: membersOf(this.sql, lookups) }
  }

  // The list and the market each fail on their own and are due again a refresh later, and the
  // galleries left are read in the next round. Nothing is tried twice in a round, and no step's
  // failure fails the alarm: one that failed would run again at once.
  override async alarm(): Promise<void> {
    this.roundRunning = true
    this.alarmScheduled = false

    try {
      await this.round(settingsOf(this.env))
    } finally {
      this.roundRunning = false
    }
  }

  private async round(settings: Settings): Promise<void> {
    const listDue = await this.step('listDueAt', settings, async () => {
      await this.readList(settings)

      return Date.now() + settings.refreshMilliseconds
    })
    const galleriesLeft = await this.indexGalleries(settings)
    const marketDue = await this.step('marketDueAt', settings, () => this.readMarket(settings))
    const galleriesDue = galleriesLeft ? Date.now() + galleryPaceMilliseconds : marketDue

    await this.ctx.storage.setAlarm(Math.min(listDue, galleriesDue, marketDue))
    this.alarmScheduled = true
  }

  // The first request starts the rounds, which then keep themselves going. No alarm is set while
  // one runs, and a request then writes nothing: the round sets the next.
  private async start(): Promise<void> {
    if (this.roundRunning || this.alarmScheduled) return
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now())
    this.alarmScheduled = true
  }

  private snapshot(): { version: string; asOf: number } | null {
    if (this.cachedSnapshot !== undefined) return this.cachedSnapshot

    const appliedHash = this.textOf('appliedHash')
    const asOf = this.textOf('asOf')

    this.cachedSnapshot =
      appliedHash === null || asOf === null
        ? null
        : { version: versionOf(appliedHash), asOf: Number(asOf) }

    return this.cachedSnapshot
  }

  // Runs a step that is due and keeps when it is due next. A step that has nothing to do yet
  // answers null, and is asked again in the next round.
  private async step(
    dueKey: 'listDueAt' | 'marketDueAt',
    settings: Settings,
    run: () => Promise<number | null>,
  ): Promise<number> {
    const due = Number(this.textOf(dueKey) ?? 0)

    if (due > Date.now()) return due

    const next = await run().catch((error: unknown) => {
      console.error(`${dueKey} failed: ${(error as Error).message}`)

      return Date.now() + settings.refreshMilliseconds
    })

    if (next === null) return Date.now() + settings.refreshMilliseconds

    this.put(dueKey, String(next))

    return next
  }

  // The curated list, when it changed. One that is malformed is refused whole, and the list in
  // use stays.
  private async readList(settings: Settings): Promise<void> {
    const etag = this.textOf('listEtag')
    const response = await fetchWithoutRedirects(settings.collectionsUrl, {
      cache: 'no-store',
      headers: etag === null ? {} : { 'If-None-Match': etag },
      signal: AbortSignal.timeout(defaultTimeoutMilliseconds),
    })

    if (response.status === 304) return
    if (!response.ok) throw new Error(`The curated list returned HTTP ${response.status}`)

    const text = await readAnswer(response, settings.collectionsUrl, maximumCuratedListBytes)
    const hash = hex.encode(sha256(new TextEncoder().encode(text)))

    if (hash === this.textOf('appliedHash')) this.unstage()
    else if (hash !== this.textOf('stagedHash')) this.stage(text, hash)

    this.put('listEtag', response.headers.get('etag'))
  }

  private stage(text: string, hash: string): void {
    const list = parseCuratedList(text)

    if (!list) throw new Error('The curated list is malformed')

    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM staged')
      this.sql.exec(
        `INSERT INTO staged (slug, name, rank, ids)
         SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'),
                json_extract(value, '$[2]'), json_extract(value, '$[3]')
         FROM json_each(?)`,
        JSON.stringify(
          list.map(({ slug, name, kind, ids }) => [
            slug,
            name,
            curatedKinds.indexOf(kind),
            JSON.stringify(ids),
          ]),
        ),
      )

      this.put('stagedHash', hash)
    })
  }

  private unstage(): void {
    this.sql.exec('DELETE FROM staged')
    this.put('stagedHash', null)
  }

  // Reads some of the staged list's galleries that aren't indexed yet, each once and for good,
  // since an inscription never changes. True while more are left.
  private async indexGalleries(settings: Settings): Promise<boolean> {
    const missing = this.missingGalleries()

    try {
      await mapWithConcurrency(
        missing.slice(0, galleriesPerRound),
        galleryConcurrency,
        async (galleryId) => {
          this.storeGallery(galleryId, await galleryItemsOf(settings.ordUrl, galleryId))
        },
      )
    } catch (error) {
      console.error(`Indexing a gallery failed: ${(error as Error).message}`)

      return false
    }

    return missing.length > galleriesPerRound
  }

  private missingGalleries(): string[] {
    return this.sql
      .exec<{ id: string }>(
        `SELECT DISTINCT listed.value AS id FROM staged, json_each(staged.ids) AS listed
         WHERE staged.rank <> ? AND listed.value NOT IN (SELECT id FROM galleries)`,
        parentRank,
      )
      .toArray()
      .map((gallery) => gallery.id)
  }

  private storeGallery(galleryId: string, items: readonly string[]): void {
    this.ctx.storage.transactionSync(() => {
      const { number } = this.sql
        .exec<{ number: number }>(
          'INSERT INTO galleries (id) VALUES (?) RETURNING number',
          galleryId,
        )
        .one()

      for (const chunk of chunksOf(items, galleryItemsPerStatement)) {
        this.sql.exec(
          'INSERT OR IGNORE INTO gallery_items (item, gallery) SELECT value, ? FROM json_each(?)',
          number,
          JSON.stringify(chunk),
        )
      }
    })
  }

  // Sales first, newest first, until a page holds one already kept or one older than the window;
  // then every floor; then all of it written at once, with a staged list that is ready. Sales
  // that take more reads than a round has go on in the next round, from where they stopped.
  private async readMarket(settings: Settings): Promise<number | null> {
    const stagedReady = this.textOf('stagedHash') !== null && this.missingGalleries().length === 0

    if (!stagedReady && this.textOf('appliedHash') === null) return null

    const slugs = this.slugsOf(stagedReady ? 'staged' : 'collections')
    // At least one, since a list is staged only with as many collections as a round can price.
    const salesReads = maximumMarketReadsPerRound - Math.ceil(slugs.length / maximumFloorSlugs)

    for (let read = 0; ; read += 1) {
      if (read === salesReads) return Date.now() + settings.marketPaceMilliseconds
      if (await this.readSales(settings)) break
    }

    const floorReads = await mapWithConcurrency(
      chunksOf(slugs, maximumFloorSlugs),
      floorConcurrency,
      (batch) => floorsOf(settings.marketUrl, settings.marketApiKey, batch),
    )
    const floors = new Map<string, number | null>()

    for (const read of floorReads) {
      for (const [slug, floor] of read) floors.set(slug, floor)
    }

    this.commit(stagedReady, floors)

    return Date.now() + settings.refreshMilliseconds
  }

  private slugsOf(table: 'staged' | 'collections'): string[] {
    return this.sql
      .exec<{ slug: string }>(`SELECT slug FROM ${table} ORDER BY slug`)
      .toArray()
      .map((collection) => collection.slug)
  }

  // One page of sales, kept until the next commit. True once the page reaches what is already
  // kept, or the end of the window. A cursor the market no longer takes ends the pass with what
  // it read dropped, so the next starts over.
  private async readSales(settings: Settings): Promise<boolean> {
    const cursor = this.textOf('salesCursor')
    const oldest = Math.floor(Date.now() / 1_000) - salesWindowSeconds
    const page = await salesPage(settings.marketUrl, settings.marketApiKey, cursor).catch(
      (error: unknown) => {
        if (cursor !== null && error instanceof MarketError && error.status === 400) {
          this.sql.exec('DELETE FROM pending_sales')
          this.put('salesCursor', null)
        }

        throw error
      },
    )
    const reachedEnd =
      page.nextCursor === null ||
      this.holdsKeptSale(page.sales) ||
      page.sales.some((sale) => sale.soldAt < oldest)

    this.sql.exec(
      `INSERT OR IGNORE INTO pending_sales (sale_id, slug, sold_at)
       SELECT json_extract(value, '$.saleId'), json_extract(value, '$.slug'), json_extract(value, '$.soldAt')
       FROM json_each(?)`,
      JSON.stringify(page.sales.filter((sale) => sale.soldAt >= oldest)),
    )
    this.put('salesCursor', reachedEnd ? null : page.nextCursor)

    return reachedEnd
  }

  private holdsKeptSale(sales: readonly Sale[]): boolean {
    const { kept } = this.sql
      .exec<{ kept: number }>(keptSalesStatement, JSON.stringify(sales.map((sale) => sale.saleId)))
      .one()

    return kept > 0
  }

  private commit(applyStaged: boolean, floors: ReadonlyMap<string, number | null>): void {
    const now = Math.floor(Date.now() / 1_000)

    this.ctx.storage.transactionSync(() => {
      if (applyStaged) this.applyStaged()

      if (floors.size > 0) {
        this.sql.exec(
          `UPDATE collections
           SET floor = json_extract(entry.value, '$[1]')
           FROM json_each(?) AS entry
           WHERE collections.slug = json_extract(entry.value, '$[0]')`,
          JSON.stringify([...floors.entries()]),
        )
      }

      this.sql.exec('INSERT OR IGNORE INTO sales SELECT sale_id, slug, sold_at FROM pending_sales')
      this.sql.exec('DELETE FROM pending_sales')
      this.sql.exec('DELETE FROM sales WHERE sold_at < ?', now - salesWindowSeconds)
      this.sql.exec(countSalesStatement)
      this.put('asOf', String(now))
    })
    this.cachedSnapshot = undefined
    this.cachedCatalogJson = null
  }

  private applyStaged(): void {
    this.sql.exec('DELETE FROM collections')
    this.sql.exec('DELETE FROM collection_parents')
    this.sql.exec('DELETE FROM collection_galleries')
    this.sql.exec(
      'INSERT INTO collections (slug, name, rank, floor, sales30d) SELECT slug, name, rank, NULL, 0 FROM staged',
    )
    this.sql.exec(
      `INSERT OR IGNORE INTO collection_parents (parent, slug)
       SELECT listed.value, staged.slug FROM staged, json_each(staged.ids) AS listed
       WHERE staged.rank = ?`,
      parentRank,
    )
    this.sql.exec(
      `INSERT OR IGNORE INTO collection_galleries (gallery, slug)
       SELECT galleries.number, staged.slug FROM staged, json_each(staged.ids) AS listed
       JOIN galleries ON galleries.id = listed.value
       WHERE staged.rank <> ?`,
      parentRank,
    )
    this.put('appliedHash', this.textOf('stagedHash'))
    this.unstage()
  }

  private get sql(): SqlStorage {
    return this.ctx.storage.sql
  }

  private textOf(key: StateKey): string | null {
    const [kept] = this.sql
      .exec<{ value: string }>('SELECT value FROM state WHERE key = ?', key)
      .toArray()

    return kept?.value ?? null
  }

  private put(key: StateKey, value: string | null): void {
    if (value === null) this.sql.exec('DELETE FROM state WHERE key = ?', key)
    else this.sql.exec('INSERT OR REPLACE INTO state (key, value) VALUES (?, ?)', key, value)
  }
}
