import {
  type CollectionCatalog,
  changedListMessage,
  invalidListMessage,
  readCollectionCatalog,
  readCollectionMembers,
} from '@saffron/chain'
import { collectionsApiFor } from '../../config/collections'
import { groupedCollections } from '../../shared/collection-value'
import { sessionKeys } from '../../shared/storage-keys'
import type {
  SnapshotCollections,
  SnapshotInscription,
  WalletNetwork,
  WalletSnapshot,
} from '../../shared/wallet-types'
import { onSnapshotChanged, type Slot, updateCollections } from '../state/snapshot-store'
import { accountStateKey } from '../state/wallet-state'
import { readStorage } from '../storage/extension-storage'
import { onEndpointsChanged } from './endpoints'
import { onLock } from './session'
import { loadSettings, onCollectionsSwitchedOff } from './settings'
import { onWalletRemoved, requireActiveWallet } from './wallets'

// How long an answer stands before the API is asked again. The API reads floors every 10 minutes.
export const refreshAfterMilliseconds = 5 * 60_000
// The most inscriptions one read asks about. A wallet with more is asked about over several.
export const maximumLookupsPerRead = 1_000

type Members = SnapshotCollections['members']

type Answer = { catalog: CollectionCatalog; members: Members } | { failure: string }

const inFlight = new Map<string, Promise<void>>()
// Timestamp until which a slot's kept snapshot is known not to need another API read, so repeated
// checks skip reading a multi-megabyte snapshot from session storage.
const notDueUntil = new Map<string, number>()
const snapshotVersions = new Map<string, number>()
let generation = 0

onLock(forgetReads)
onWalletRemoved(forgetReads)
onEndpointsChanged(forgetReads)
onCollectionsSwitchedOff(forgetReads)
onSnapshotChanged((slot) => {
  const key = accountStateKey(slot.walletId, slot.network)
  notDueUntil.delete(key)
  snapshotVersions.set(key, (snapshotVersions.get(key) ?? 0) + 1)
})

// Asks the collections API about the active wallet's inscriptions, when that is due, and keeps
// what it answers with the wallet's snapshot, or why it didn't answer. A page hears of either as
// the snapshot changes. This is never part of a sync: a wallet syncs and sends with the API down.
export async function refreshCollections(): Promise<void> {
  const [record, settings] = await Promise.all([requireActiveWallet(), loadSettings()])
  const apiUrl = collectionsApiFor(settings, settings.network)

  if (!apiUrl) return

  const slot = { walletId: record.id, network: settings.network }
  const key = accountStateKey(slot.walletId, slot.network)
  const until = notDueUntil.get(key)

  if (until !== undefined && Date.now() < until) return

  const running = inFlight.get(key)

  if (running) return running

  const read = readWhenDue(apiUrl, slot, key, generation).finally(() => {
    if (inFlight.get(key) === read) inFlight.delete(key)
  })

  inFlight.set(key, read)

  return read
}

// A read under way then is for a wallet, a session, servers or a setting that are gone: it asks
// nothing more and keeps nothing.
function forgetReads(): void {
  generation += 1
  inFlight.clear()
  notDueUntil.clear()
  snapshotVersions.clear()
}

async function readWhenDue(
  apiUrl: string,
  slot: Slot,
  key: string,
  started: number,
): Promise<void> {
  const versionBeforeRead = snapshotVersions.get(key) ?? 0
  const snapshot = await readStorage<WalletSnapshot>(
    'session',
    sessionKeys.snapshot(slot.walletId, slot.network),
  )

  if (!snapshot) return

  const nextDue = nextDueAt(snapshot)

  if (nextDue !== null && Date.now() < nextDue) {
    if (started === generation && (snapshotVersions.get(key) ?? 0) === versionBeforeRead) {
      notDueUntil.set(key, nextDue)
    }
    return
  }

  const answer = await askApi(apiUrl, slot.network, snapshot, started).catch(
    (error: unknown): Answer => ({ failure: (error as Error).message }),
  )
  let nextAfter: number | null | undefined
  let versionAtPatch = 0

  await updateCollections(slot, (current) => {
    if (!answer || started !== generation) return null

    const next = answered(current, answer)
    nextAfter = nextDueAt({ inscriptions: current.inscriptions, collections: next })
    versionAtPatch = snapshotVersions.get(key) ?? 0

    return next
  })

  if (
    nextAfter !== undefined &&
    started === generation &&
    (snapshotVersions.get(key) ?? 0) === versionAtPatch
  ) {
    if (nextAfter === null) notDueUntil.delete(key)
    else notDueUntil.set(key, nextAfter)
  }
}

// Timestamp when a snapshot is next due for a collections read, or null when it is due now.
// Due with nothing kept, after a read that failed, once the last answer is old, and while an
// inscription whose parents are read hasn't been asked about. A wallet with no inscription asks
// nothing until a new snapshot arrives.
function nextDueAt({
  inscriptions,
  collections,
}: Pick<WalletSnapshot, 'inscriptions' | 'collections'>): number | null {
  if (inscriptions.length === 0) return Number.POSITIVE_INFINITY
  if (!collections || collections.failure !== null) return null
  if (unasked(inscriptions, collections.members).length > 0) return null

  return collections.readAt + refreshAfterMilliseconds
}

// The catalog, and the collection of each inscription not asked about under its version yet. An
// inscription's parents come with its number, so one ord hasn't numbered for Saffron yet waits.
// Null for a read forgotten while the catalog was read, before any inscription is named.
async function askApi(
  apiUrl: string,
  network: WalletNetwork,
  { inscriptions, collections }: WalletSnapshot,
  started: number,
): Promise<Answer | null> {
  const catalog = await readCollectionCatalog(apiUrl, network)

  if (started !== generation) return null

  const members = collections?.version === catalog.version ? { ...collections.members } : {}
  const asked = unasked(inscriptions, members).slice(0, maximumLookupsPerRead)

  if (asked.length > 0) {
    const answer = await readCollectionMembers(
      apiUrl,
      network,
      asked.map(({ id, parents }) => ({ id, parents })),
    )

    if (answer.version !== catalog.version) throw new Error(changedListMessage)

    for (const [position, { id }] of asked.entries()) members[id] = answer.members[position] ?? null
  }

  const slugs = new Set(catalog.collections.map((collection) => collection.slug))

  if (Object.values(members).some((slug) => slug !== null && !slugs.has(slug))) {
    throw new Error(invalidListMessage)
  }

  return { catalog, members }
}

function unasked(inscriptions: readonly SnapshotInscription[], members: Members) {
  return inscriptions.filter(({ id, number }) => number !== null && !Object.hasOwn(members, id))
}

// What the snapshot keeps of an answer. A failure leaves what an earlier read answered beside its
// reason, so the next read asks only about what is new.
function answered(snapshot: WalletSnapshot, answer: Answer): SnapshotCollections {
  const readAt = Date.now()

  if ('failure' in answer) {
    const kept = snapshot.collections ?? {
      version: '',
      asOf: 0,
      ...groupedCollections(snapshot.inscriptions, {}, new Map()),
    }

    return { ...kept, readAt, failure: answer.failure }
  }

  const { catalog, members } = answer
  const collections = new Map(
    catalog.collections.map((collection) => [collection.slug, collection]),
  )

  return {
    version: catalog.version,
    asOf: catalog.asOf,
    readAt,
    failure: null,
    ...groupedCollections(snapshot.inscriptions, members, collections),
  }
}
