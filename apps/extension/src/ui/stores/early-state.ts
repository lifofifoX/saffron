import { browser } from 'wxt/browser'
import { sendOperation } from '../../messaging/client'
import { sessionKeys } from '../../shared/storage-keys'
import type { AppState, WalletNetwork, WalletSnapshot } from '../../shared/wallet-types'

type AskedAppState = {
  take: () => Promise<AppState | null>
  cancel: () => void
}

let pageLoadsSnapshots = true
let asked: AskedAppState | null = null
let activeAsked: AskedAppState | null = null
let askedMemory: Promise<Record<string, unknown>> | null = null
let cancelMemoryWatch: (() => void) | null = null
let memoryWrites = 0

export function loadsSnapshots(): boolean {
  return pageLoadsSnapshots
}

export function setLoadsSnapshots(enabled: boolean): void {
  pageLoadsSnapshots = enabled
}

async function readUntilStable<Value>(
  key: string,
  version: () => number,
  shouldCancel?: () => boolean,
): Promise<Value | null> {
  let stored: Value | null = null
  let seen: number

  do {
    if (shouldCancel?.()) return null

    seen = version()

    const entry = await browser.storage.session.get(key)

    if (shouldCancel?.()) return null

    stored = (entry[key] as Value | undefined) ?? null
  } while (version() !== seen)

  return stored
}

// Reads the active wallet's snapshot directly from session storage. If storage changes that key
// while the read is in flight, reads again so the returned value follows storage write order
// (including removals and clock jumps) without comparing wall-clock timestamps.
export async function readSessionSnapshot(
  walletId: string,
  network: WalletNetwork,
  shouldCancel?: () => boolean,
): Promise<WalletSnapshot | null> {
  const key = sessionKeys.snapshot(walletId, network)
  let writes = 0
  const onChanged = (changes: Record<string, unknown>) => {
    if (key in changes) writes += 1
  }

  browser.storage.session.onChanged.addListener(onChanged)

  try {
    return await readUntilStable<WalletSnapshot>(key, () => writes, shouldCancel)
  } finally {
    browser.storage.session.onChanged.removeListener(onChanged)
  }
}

// A page asks for the app state as its first script runs, before its app's scripts load, so a
// service worker Chrome has stopped starts while they do. When the page uses snapshots and
// app.state answers unlocked, it reads the active wallet's snapshot directly from session storage
// while watching for a lock, unlock, or snapshot update until the app takes the answer. A failure
// shows once the app takes it, unless a lock or session change already invalidated the request.
export function askForAppState(withSnapshot = true): void {
  asked?.cancel()
  activeAsked?.cancel()
  activeAsked = null
  pageLoadsSnapshots = withSnapshot

  let cancelled = false
  let sessionChanged = false
  let snapshotKey: string | null = null
  let snapshotWrites = 0
  let prefetchedVersion = 0
  let prefetched: AppState | null = null
  let resolveInvalidated: (() => void) | null = null

  const invalidated = new Promise<null>((resolve) => {
    resolveInvalidated = () => resolve(null)
  })

  const isInvalidated = () => cancelled || sessionChanged

  let listening = true
  const detach = () => {
    if (!listening) return

    listening = false
    browser.storage.session.onChanged.removeListener(onChanged)
  }

  const invalidate = (fromSessionChange: boolean) => {
    if (fromSessionChange) sessionChanged = true
    else cancelled = true

    prefetched = null
    detach()
    resolveInvalidated?.()
    resolveInvalidated = null
  }

  const onChanged = (changes: Record<string, unknown>) => {
    if (sessionKeys.dataKey in changes) {
      invalidate(true)
      return
    }
    if (snapshotKey && snapshotKey in changes) snapshotWrites += 1
  }

  browser.storage.session.onChanged.addListener(onChanged)

  const loaded = sendOperation('app.state', null)
    .then(async (state): Promise<void> => {
      if (isInvalidated()) return
      if (!withSnapshot || !state.vault.unlocked || !state.activeWalletId) {
        prefetched = { ...state, snapshot: null }
        return
      }

      const key = sessionKeys.snapshot(state.activeWalletId, state.settings.network)

      snapshotKey = key

      const stored = await readUntilStable<WalletSnapshot>(key, () => snapshotWrites, isInvalidated)

      if (isInvalidated()) return

      prefetchedVersion = snapshotWrites
      prefetched = { ...state, snapshot: stored }
    })
    .catch((error) => {
      detach()
      throw error
    })

  loaded.catch(() => undefined)

  const entry: AskedAppState = {
    cancel: () => {
      if (activeAsked === entry) activeAsked = null
      invalidate(false)
    },
    take: () => {
      if (isInvalidated()) {
        detach()
        if (activeAsked === entry) activeAsked = null
        return Promise.resolve(null)
      }

      const settled = loaded.then(
        async () => {
          try {
            const state = prefetched

            prefetched = null

            if (isInvalidated() || !state) return null
            if (!snapshotKey || !state.activeWalletId || snapshotWrites === prefetchedVersion) {
              return state
            }

            const current = await readUntilStable<WalletSnapshot>(
              snapshotKey,
              () => snapshotWrites,
              isInvalidated,
            )

            return isInvalidated() ? null : { ...state, snapshot: current }
          } finally {
            detach()
            if (activeAsked === entry) activeAsked = null
          }
        },
        (error) => {
          detach()
          if (activeAsked === entry) activeAsked = null
          if (isInvalidated()) return null

          throw error
        },
      )

      settled.catch(() => undefined)

      return Promise.race([settled, invalidated])
    },
  }

  asked = entry
}

// Reads popup memory alongside app.state so reopening a draft pays no extra storage round-trip.
// Watching session storage until the read is consumed ensures a removal while the popup opens (such
// as a broadcast finishing and clearing its Review) never restores stale memory.
export function askForPopupMemory(): void {
  cancelMemoryWatch?.()
  memoryWrites = 0

  const onChanged = (changes: Record<string, unknown>) => {
    if (sessionKeys.popupMemory in changes) memoryWrites += 1
  }

  browser.storage.session.onChanged.addListener(onChanged)
  cancelMemoryWatch = () => {
    browser.storage.session.onChanged.removeListener(onChanged)
    cancelMemoryWatch = null
  }
  askedMemory = browser.storage.session.get(sessionKeys.popupMemory)
  askedMemory.catch(() => undefined)
}

// The answer asked for as the page opened, for the app's first read alone: every later one asks
// again. Resolves to null immediately if the session locks/unlocks or a newer refresh cancels it.
export function takeAskedAppState(): Promise<AppState | null> | null {
  const taken = asked

  asked = null

  if (!taken) return null

  activeAsked = taken

  return taken.take()
}

export function cancelAskedAppState(): void {
  asked?.cancel()
  asked = null
  activeAsked?.cancel()
  activeAsked = null
}

export function cancelAskedPopupMemory(): void {
  askedMemory = null
  cancelMemoryWatch?.()
}

export function peekAskedPopupMemory(): Promise<Record<string, unknown>> | null {
  return askedMemory
}

export function takeAskedPopupMemory(): Promise<Record<string, unknown>> | null {
  const taken = askedMemory

  askedMemory = null

  if (!taken) {
    cancelMemoryWatch?.()
    return null
  }

  return taken.then(
    async (stored) => {
      try {
        if (memoryWrites === 0) return stored

        const current = await readUntilStable<unknown>(sessionKeys.popupMemory, () => memoryWrites)

        return current === null ? {} : { [sessionKeys.popupMemory]: current }
      } finally {
        cancelMemoryWatch?.()
      }
    },
    (error) => {
      cancelMemoryWatch?.()
      throw error
    },
  )
}
