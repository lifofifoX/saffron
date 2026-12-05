import { sessionKeys } from '../../shared/storage-keys'
import type { WalletNetwork } from '../../shared/wallet-types'
import { LockedError, watchForLock } from '../services/session'
import type { WalletRecord } from '../state/wallet-state'
import { readStorage, updateSession } from '../storage/extension-storage'
import {
  accountOf,
  activeSite,
  checkedPrimary,
  connectProblem,
  readSiteAccount,
} from './connections'
import { emitToSites } from './site-documents'

type Audience = {
  lockedSince: () => boolean
  record: WalletRecord | null
  network: WalletNetwork
  account: string | null
  sites: string[]
}

type Announcement = { walletId: string; resume?: () => Promise<void> }
const announcements = new Set<Announcement>()

async function runAnnouncement(walletId: string, changed: boolean, send: () => Promise<void>) {
  if (!changed) {
    const active = [...announcements].find((entry) => entry.walletId === walletId)
    if (active) {
      active.resume = send
      return
    }
  }
  const active: Announcement = { walletId }
  announcements.add(active)
  try {
    await send()
  } finally {
    announcements.delete(active)
    if (active.resume) await runAnnouncement(walletId, false, active.resume)
  }
}

// Runs a change of the active wallet or the wallet's ordinals address, then tells the sites it
// concerns: those connected to the wallet there now hear its account, and those only
// connected to the old one hear that they have none. Events are best effort; the change stands
// either way.
export async function announcingChanges<Result>(change: () => Promise<Result>): Promise<Result> {
  const before = await audience().catch(() => null)
  const result = await change()

  audience()
    .then((after) => announce(before, after))
    .catch(() => undefined)

  return result
}

export async function announceSyncedPrimary(
  walletId: string,
  network: WalletNetwork,
  primaryChanged: boolean,
): Promise<void> {
  await runAnnouncement(walletId, primaryChanged, async () => {
    if (
      !primaryChanged &&
      (await readStorage('session', sessionKeys.pendingAccountEvent)) !== walletId
    )
      return

    const current = await audience()
    if (current?.record?.id === walletId && current.network === network) {
      await announceAccount(current, primaryChanged)
    }
  })
}

export async function announceDisconnect(origin: string): Promise<void> {
  const site = new Set([origin])

  await emitToSites(site, 'accountsChanged', [[]])
  await emitToSites(site, 'disconnect', [])
}

async function announce(before: Audience | null, after: Audience | null): Promise<void> {
  if (!before || !after || after.lockedSince()) return
  const switched = before.record?.id !== after.record?.id
  if (!switched && before.account === after.account) return

  const left = new Set(before.sites.filter((site) => !after.sites.includes(site)))
  await emitToSites(left, 'accountsChanged', [[]])
  if (after.record) await runAnnouncement(after.record.id, true, () => announceAccount(after, true))
}

async function announceAccount(after: Audience, changed: boolean): Promise<void> {
  const shown = after.account
  if (!after.record || !shown || after.sites.length === 0) return
  const wallet = { record: after.record, network: after.network, lockedSince: after.lockedSince }
  const connectedSites = async () =>
    new Set((await readSiteAccount(wallet, undefined, shown)).connectedSites)

  // Clear the old account before a chain request can delay or prevent its replacement.
  async function clearBeforeHistory(address: string): Promise<void> {
    if (address !== shown) return
    await updateSession(sessionKeys.pendingAccountEvent, () => wallet.record.id)
    await emitToSites(connectedSites, 'accountsChanged', [[]])
  }

  const primary = await checkedPrimary(wallet, undefined, changed ? clearBeforeHistory : undefined)
  // A narrower window announces its new primary separately.
  if (primary.address !== shown) return

  await emitToSites(connectedSites, 'accountsChanged', [[shown]])
  await updateSession<string | null>(sessionKeys.pendingAccountEvent, (current) =>
    current === wallet.record.id ? null : current,
  )
}

async function audience(): Promise<Audience | null> {
  const lockedSince = watchForLock()
  let active: Awaited<ReturnType<typeof activeSite>>

  try {
    active = await activeSite()
  } catch (error) {
    if (error instanceof LockedError) return null
    throw error
  }

  const { record, network, sites } = active

  if (!record || sites.length === 0 || connectProblem(record, network)) {
    return { lockedSince, record, network, account: null, sites: [] }
  }

  return { lockedSince, record, network, account: await accountOf(record, network), sites }
}
