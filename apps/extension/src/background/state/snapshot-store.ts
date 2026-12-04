import { buildNetworks } from '@saffron/chain'
import { openJson, type SealedBox, sealJson } from '@saffron/vault'
import { hex } from '@scure/base'
import { buildNetwork } from '../../config/network'
import { carriedCollections } from '../../shared/collection-value'
import { localKeys, sessionKeys } from '../../shared/storage-keys'
import {
  type SnapshotCollections,
  snapshotFormat,
  type WalletNetwork,
  type WalletSnapshot,
} from '../../shared/wallet-types'
import { onLock, requireSession, type UnlockedSession } from '../services/session'
import { fillWalletTotal } from '../services/wallet-totals'
import {
  readStorage,
  readStorageEntries,
  removeStorage,
  storedKeys,
  updateSession,
  writeSession,
  writeStorage,
} from '../storage/extension-storage'

// Every wallet's snapshot on the build's network, while together they stay under this much JSON,
// which is what Chrome's 10 MB cap on session storage leaves: it counts a snapshot there at about
// three times its JSON. Past it the ones synced longest ago go, so a wallet with very many coins
// keeps only its own. A snapshot larger than this isn't sealed at rest either.
export const keptSnapshotCharacters = 3_000_000

export type Slot = { walletId: string; network: WalletNetwork }

type StoredSnapshot = { slot: Slot; snapshot: WalletSnapshot; characters: number }

// A snapshot sealed in another format may have another shape, so it is never shown.
type SealedSnapshot = { format: number; snapshot: WalletSnapshot }

let restoring: Promise<void> | null = null
let pending: Promise<unknown> = Promise.resolve()
// What each slot's sealed snapshot holds, but for its sync time, since this service worker sealed it.
let sealedDigests = new Map<string, string>()

onLock(() => {
  restoring = null
  sealedDigests = new Map()
})

// Resolves once every store, restore and removal queued so far has landed or failed.
export function snapshotUpdatesSettled(): Promise<unknown> {
  return pending
}

// Each sync's snapshot goes to session storage for the popup and is sealed at rest with the data
// key, so Home shows the last balances at once after a wallet switch, a lock or a browser restart
// while a sync reads the chain again. A sync doesn't ask the collections API, so its snapshot takes
// what the one kept before it has from there, and is answered as it was stored.
export function storeSnapshot(
  snapshot: WalletSnapshot,
  walletIds: string[],
): Promise<WalletSnapshot> {
  return inTurn(async () => {
    const session = await requireSession()
    const slot = { walletId: snapshot.walletId, network: snapshot.network }
    const previous = await readStorage<WalletSnapshot>('session', sessionKey(slot))
    const stored = {
      ...snapshot,
      collections: carriedCollections(previous?.collections ?? null, snapshot.inscriptions),
    }
    const serialized = normalizedSnapshotJson(stored)
    const otherSlots = slotsOf(walletIds).filter((other) => !sameSlot(other, slot))

    if (otherSlots.length > 0) {
      const others = await sessionSnapshots(otherSlots)
      const kept = keptAlongside(others, serialized.characters)

      await forgetSlots(
        others.filter((stored) => !kept.includes(stored)).map((stored) => stored.slot),
      )
    }

    await keep(stored, serialized, slot, session)

    return stored
  })
}

// What a read of the collections API changes in the snapshot kept for a wallet, when one is kept
// and the change isn't null. It is made on the snapshot as it is by then, so a sync stored while
// the API was read keeps its coins.
export function updateCollections(
  slot: Slot,
  change: (snapshot: WalletSnapshot) => SnapshotCollections | null,
): Promise<void> {
  return inTurn(async () => {
    const session = await requireSession()
    const snapshot = await readStorage<WalletSnapshot>('session', sessionKey(slot))
    const collections = snapshot && change(snapshot)

    if (!snapshot || !collections) return

    const changed = { ...snapshot, collections }

    await keep(changed, normalizedSnapshotJson(changed), slot, session)
  })
}

// Session storage is empty after a browser restart, so the sealed snapshots fill it again once
// the wallet unlocks, and the Wallets list's totals with them. A snapshot a sync stored meanwhile is
// newer and stays.
export function restoreSnapshots(walletIds: string[]): Promise<void> {
  restoring ??= inTurn(() => restore(walletIds)).catch((error: unknown) => {
    restoring = null
    throw error
  })

  return restoring
}

// On every network, so none that an earlier build kept on another outlives its wallet.
export function forgetSnapshots(walletIds: string[]): Promise<void> {
  const slots = walletIds.flatMap((walletId) =>
    buildNetworks.map((network) => ({ walletId, network })),
  )

  return inTurn(() => forgetSlots(slots))
}

async function keep(
  snapshot: WalletSnapshot,
  serialized: { json: string | null; characters: number },
  slot: Slot,
  session: UnlockedSession,
): Promise<void> {
  const sealed: SealedSnapshot = { format: snapshotFormat, snapshot }

  await writeSession(sessionKey(slot), snapshot)

  if (serialized.json === null || serialized.characters > keptSnapshotCharacters) {
    sealedDigests.delete(sealedKey(slot))
    await removeStorage('local', sealedKey(slot))
    return
  }

  // A sync that found nothing new changes only the sync time, not worth sealing megabytes for.
  const digest = await contentDigest(serialized.json)

  if (sealedDigests.get(sealedKey(slot)) === digest) return

  await writeStorage(
    'local',
    sealedKey(slot),
    await sealJson(session.dataKey, session.vaultId, purposeOf(slot), sealed),
  )
  sealedDigests.set(sealedKey(slot), digest)
}

// One store, restore or removal at a time, so none decides what to keep from a view another is
// changing.
function inTurn<Result>(step: () => Promise<Result>): Promise<Result> {
  const next = pending.then(step)

  pending = next.catch(() => undefined)

  return next
}

async function restore(walletIds: string[]): Promise<void> {
  const session = await requireSession()
  const slots = slotsOf(walletIds)
  const inSession = await storedKeys('session', slots.map(sessionKey))
  const missing = slots.filter((slot) => !inSession.has(sessionKey(slot)))

  if (missing.length === 0) return

  const sealedBoxes = await readStorageEntries<SealedBox>('local', missing.map(sealedKey))

  await allFinished(
    missing.map(async (slot) => {
      const sealed = sealedBoxes[sealedKey(slot)]

      if (!sealed) return

      const opened = await openJson<SealedSnapshot>(
        session.dataKey,
        session.vaultId,
        purposeOf(slot),
        sealed,
      )

      if (opened.format !== snapshotFormat) {
        await removeStorage('local', sealedKey(slot))
        return
      }

      await allFinished([
        updateSession<WalletSnapshot>(sessionKey(slot), (current) =>
          current && current.syncedAt >= opened.snapshot.syncedAt ? current : opened.snapshot,
        ),
        fillWalletTotal(slot.walletId, slot.network, opened.snapshot.balances.total),
      ])
    }),
  )
}

// Waits for every step, then fails with the first failure, so none of them still writes once a
// restore has answered and the next store, restore or removal has its turn.
async function allFinished(steps: Promise<void>[]): Promise<void> {
  const results = await Promise.allSettled(steps)
  const failed = results.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  )

  if (failed) throw failed.reason
}

async function sessionSnapshots(slots: Slot[]): Promise<StoredSnapshot[]> {
  const stored = await readStorageEntries<WalletSnapshot>('session', slots.map(sessionKey))

  return slots.flatMap((slot) => {
    const snapshot = stored[sessionKey(slot)]

    return snapshot ? [{ slot, snapshot, characters: JSON.stringify(snapshot).length }] : []
  })
}

// The most recently synced others, while they fit beside the new snapshot.
function keptAlongside(others: StoredSnapshot[], characters: number): StoredSnapshot[] {
  const kept: StoredSnapshot[] = []
  const recentFirst = [...others].sort(
    (first, second) => second.snapshot.syncedAt - first.snapshot.syncedAt,
  )
  let total = characters

  for (const stored of recentFirst) {
    total += stored.characters

    if (total > keptSnapshotCharacters) break

    kept.push(stored)
  }

  return kept
}

async function forgetSlots(slots: Slot[]): Promise<void> {
  if (slots.length === 0) return

  for (const slot of slots) sealedDigests.delete(sealedKey(slot))

  await removeStorage('session', slots.map(sessionKey))
  await removeStorage('local', slots.map(sealedKey))
}

function slotsOf(walletIds: string[]): Slot[] {
  return walletIds.map((walletId) => ({ walletId, network: buildNetwork() }))
}

function sameSlot(first: Slot, second: Slot): boolean {
  return first.walletId === second.walletId && first.network === second.network
}

function sessionKey(slot: Slot): string {
  return sessionKeys.snapshot(slot.walletId, slot.network)
}

function sealedKey(slot: Slot): string {
  return localKeys.sealedSnapshot(slot.walletId, slot.network)
}

// Serializes the snapshot once with its sync and collection read times zeroed for digesting, and
// adjusts its length for those two fields so callers need not stringify the snapshot twice.
// Oversized snapshots are never sealed, so their JSON is dropped as soon as its length is known.
function normalizedSnapshotJson(snapshot: WalletSnapshot): {
  json: string | null
  characters: number
} {
  const collections = snapshot.collections && { ...snapshot.collections, readAt: 0 }
  const json = JSON.stringify({ ...snapshot, syncedAt: 0, collections })
  const characters =
    json.length +
    (JSON.stringify(snapshot.syncedAt).length - 1) +
    (snapshot.collections ? JSON.stringify(snapshot.collections.readAt).length - 1 : 0)

  return { json: characters > keptSnapshotCharacters ? null : json, characters }
}

// Leaves out when the chain and the collections API were read, which change with every read.
async function contentDigest(normalizedJson: string): Promise<string> {
  const content = new TextEncoder().encode(normalizedJson)

  return hex.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', content)))
}

function purposeOf(slot: Slot): string {
  return `snapshot:${slot.walletId}:${slot.network}`
}
