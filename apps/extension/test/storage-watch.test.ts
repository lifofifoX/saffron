import { effect } from '@preact/signals'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { sessionKeys } from '../src/shared/storage-keys'
import { watchLock } from '../src/ui/session/lock'
import {
  appState,
  refreshAppState,
  resetSyncTracking,
  syncWallet,
  watchSnapshots,
} from '../src/ui/stores/app'
import { remoteWalletState, serve, settle, walletSnapshot, walletState } from './popup-render'

let stopCounting: () => void
let updates: number

function countStateUpdates(): void {
  updates = -1
  stopCounting = effect(() => {
    appState.value
    updates += 1
  })
}

describe("the pages' storage watchers", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState()
  })

  afterEach(() => {
    stopCounting?.()
    vi.restoreAllMocks()
  })

  it('listen to session storage only, not the sealed copies in local storage', () => {
    watchSnapshots()
    watchLock()

    expect(fakeBrowser.storage.onChanged.hasListeners()).toBe(false)
    expect(fakeBrowser.storage.session.onChanged.hasListeners()).toBe(true)
  })

  it("show a sync's snapshot once, though its storage change carries it again", async () => {
    const synced = walletSnapshot({ syncedAt: 2 })

    serve(() => ({ ok: true, result: synced }))
    watchSnapshots()
    countStateUpdates()

    await syncWallet()
    await fakeBrowser.storage.session.set({ [sessionKeys.snapshot('first', 'regtest')]: synced })
    await settle()

    expect(updates).toBe(1)
    expect(appState.value?.snapshot?.syncedAt).toBe(2)
  })

  it('show a newer snapshot that arrives in session storage', async () => {
    watchSnapshots()
    countStateUpdates()

    await fakeBrowser.storage.session.set({
      [sessionKeys.snapshot('first', 'regtest')]: walletSnapshot({ syncedAt: 3 }),
    })

    expect(updates).toBe(1)
    expect(appState.value?.snapshot?.syncedAt).toBe(3)
  })

  it('clears the shown snapshot when its session slot is removed and ignores a late pre-removal sync reply', async () => {
    const key = sessionKeys.snapshot('first', 'regtest')
    const { held } = serve(() => 'hold')

    await fakeBrowser.storage.session.set({ [key]: walletSnapshot({ syncedAt: 2 }) })
    appState.value = walletState({ syncedAt: 2 })
    watchSnapshots()

    const pendingSync = syncWallet()

    await settle()
    await fakeBrowser.storage.session.remove(key)

    expect(appState.value?.snapshot).toBeNull()

    held[0]?.respond({ ok: true, result: walletSnapshot({ syncedAt: 2 }) })
    await pendingSync

    expect(appState.value?.snapshot).toBeNull()
  })

  it('applies a newer storage write even if the clock moved backwards', async () => {
    watchSnapshots()
    appState.value = walletState({ syncedAt: 100 })

    await fakeBrowser.storage.session.set({
      [sessionKeys.snapshot('first', 'regtest')]: walletSnapshot({ syncedAt: 50 }),
    })

    expect(appState.value?.snapshot?.syncedAt).toBe(50)
  })

  it('preserves snapshot identity and newer collections across a metadata refresh', async () => {
    const key = sessionKeys.snapshot('first', 'regtest')
    const newerCollections = {
      version: '1',
      asOf: 20,
      readAt: 20,
      failure: null,
      members: {},
      groups: [],
      total: '0',
      unchecked: 0,
    }
    const displayed = walletSnapshot({ syncedAt: 10, collections: newerCollections })

    appState.value = { ...walletState(), snapshot: displayed }
    await fakeBrowser.storage.session.set({
      [key]: walletSnapshot({
        syncedAt: 10,
        collections: { ...newerCollections, readAt: 10 },
      }),
    })
    serve(() => ({ ok: true, result: remoteWalletState() }))

    await refreshAppState()

    expect(appState.value?.snapshot).toBe(displayed)
  })

  it('reuses the live watched snapshot across same-wallet metadata refreshes without re-reading storage', async () => {
    const key = sessionKeys.snapshot('first', 'regtest')
    const initial = walletSnapshot({ syncedAt: 10 })

    await fakeBrowser.storage.session.set({ [key]: initial })
    serve(() => ({ ok: true, result: remoteWalletState() }))
    watchSnapshots()

    await refreshAppState()
    expect(appState.value?.snapshot).toEqual(initial)

    const reads = vi.spyOn(fakeBrowser.storage.session, 'get')

    await refreshAppState()
    expect(reads).not.toHaveBeenCalled()
    expect(appState.value?.snapshot).toEqual(initial)

    await fakeBrowser.storage.session.remove(key)
    await refreshAppState()
    expect(reads).not.toHaveBeenCalled()
    expect(appState.value?.snapshot).toBeNull()
  })

  it('ignores a late sync reply for wallet A after wallet A snapshot was removed while viewing wallet B', async () => {
    const keyA = sessionKeys.snapshot('first', 'regtest')
    const { held } = serve(() => 'hold')

    await fakeBrowser.storage.session.set({
      [keyA]: walletSnapshot({ walletId: 'first', syncedAt: 2 }),
    })
    appState.value = walletState({ walletId: 'first', syncedAt: 2 })
    watchSnapshots()

    const syncA = syncWallet()

    await settle()
    appState.value = {
      ...walletState({ walletId: 'second', syncedAt: 1 }),
      activeWalletId: 'second',
    }
    await fakeBrowser.storage.session.remove(keyA)
    appState.value = { ...walletState(), activeWalletId: 'first', snapshot: null }

    held[0]?.respond({ ok: true, result: walletSnapshot({ walletId: 'first', syncedAt: 2 }) })
    await syncA

    expect(appState.value?.snapshot).toBeNull()
  })
})
