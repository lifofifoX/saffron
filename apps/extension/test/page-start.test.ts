import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { pageKeys, sessionKeys } from '../src/shared/storage-keys'
import { startPage } from '../src/ui/page-start'
import {
  applyStateFrom,
  appState,
  clearUnlockedState,
  refreshAppState,
  setLoadsSnapshots,
} from '../src/ui/stores/app'
import { takeAskedAppState, takeAskedPopupMemory } from '../src/ui/stores/early-state'
import { currentScreen, resetTo } from '../src/ui/stores/navigation'
import { restorePopupMemory } from '../src/ui/stores/popup-memory'
import { clearSendDrafts, sendDrafts } from '../src/ui/stores/send-draft'
import { remoteWalletState, requestsFor, serve, settle, walletSnapshot } from './popup-render'

describe('a wallet page as its first script runs', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    takeAskedAppState()
    takeAskedPopupMemory()
    resetTo({ name: 'home' })
    appState.value = null
    delete document.documentElement.dataset.theme
  })

  afterEach(() => {
    setLoadsSnapshots(true)
    clearSendDrafts()
    vi.restoreAllMocks()
  })

  it('asks for the app state before its app loads, which then reads that answer', async () => {
    const { requests } = serve(() => ({ ok: true, result: remoteWalletState() }))

    startPage()
    await settle()

    expect(requestsFor(requests, 'app.state')).toBe(1)
    expect(appState.value).toBeNull()

    await refreshAppState()

    expect(appState.value?.activeWalletId).toBe('first')
    expect(requestsFor(requests, 'app.state')).toBe(1)
  })

  it('answers the first read alone: a later one asks again', async () => {
    const { requests } = serve(() => ({ ok: true, result: remoteWalletState() }))

    startPage()
    await refreshAppState()
    await refreshAppState()

    expect(requestsFor(requests, 'app.state')).toBe(2)
  })

  it("leaves a failed answer for the app's first read to show, and detaches its listener immediately", async () => {
    serve(() => ({ ok: false, error: 'The stored vault is damaged' }))

    startPage(false)
    await settle()

    expect(fakeBrowser.storage.session.onChanged.hasListeners()).toBe(false)
    await expect(refreshAppState()).rejects.toThrow('The stored vault is damaged')
  })

  it('shows the stored theme and palette, and dark Mulberry when none is stored', () => {
    serve(() => ({ ok: true, result: remoteWalletState() }))

    startPage()

    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.dataset.palette).toBe('mulberry')

    localStorage.setItem(pageKeys.theme, 'light')
    localStorage.setItem(pageKeys.palette, 'graphite')
    startPage()

    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.dataset.palette).toBe('graphite')
  })

  it('reads popup memory in parallel with the app state, and skips it when not remembering', async () => {
    serve(() => ({ ok: true, result: remoteWalletState() }))
    await fakeBrowser.storage.session.set({
      [sessionKeys.popupMemory]: {
        walletId: 'first',
        network: 'regtest',
        stack: [{ name: 'home' }, { name: 'send' }],
        drafts: {},
        servers: null,
      },
    })

    startPage(false)
    expect(takeAskedPopupMemory()).toBeNull()

    startPage(true)
    await refreshAppState()
    await restorePopupMemory()

    expect(currentScreen.value).toEqual({ name: 'send' })
  })

  it('drops prefetched popup memory if the service worker cleared it before restore', async () => {
    const { held } = serve(() => 'hold')

    await fakeBrowser.storage.session.set({
      [sessionKeys.popupMemory]: {
        walletId: 'first',
        network: 'regtest',
        stack: [{ name: 'home' }, { name: 'send' }, { name: 'review', preview: {} }],
        drafts: {},
        servers: null,
      },
    })

    startPage(true)
    await settle()

    // Broadcast finishes in the service worker and deletes saved popup memory before app.state returns.
    await fakeBrowser.storage.session.remove(sessionKeys.popupMemory)
    held[0]?.respond({ ok: true, result: remoteWalletState() })

    await refreshAppState()
    await restorePopupMemory()

    expect(currentScreen.value).toEqual({ name: 'home' })
  })

  it('reads the active snapshot directly from session storage once app.state answers unlocked, and takes newer updates before consumption', async () => {
    const initial = walletSnapshot({ syncedAt: 10 })
    const updated = walletSnapshot({ syncedAt: 20 })
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')

    await fakeBrowser.storage.session.set({ [snapshotKey]: initial })
    serve(() => ({ ok: true, result: remoteWalletState() }))

    startPage(false)
    await settle()

    await fakeBrowser.storage.session.set({ [snapshotKey]: updated })
    await refreshAppState()

    expect(appState.value?.snapshot).toEqual(updated)
  })

  it('clears the prefetched snapshot if it is removed from session storage before consumption', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')

    await fakeBrowser.storage.session.set({ [snapshotKey]: walletSnapshot({ syncedAt: 10 }) })
    serve(() => ({ ok: true, result: remoteWalletState() }))

    startPage(false)
    await settle()

    await fakeBrowser.storage.session.remove(snapshotKey)
    await refreshAppState()

    expect(appState.value?.snapshot).toBeNull()
  })

  it('honors deletion followed by a recreated snapshot with an earlier clock timestamp', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')
    const recreated = walletSnapshot({ syncedAt: 5 })

    await fakeBrowser.storage.session.set({ [snapshotKey]: walletSnapshot({ syncedAt: 10 }) })
    serve(() => ({ ok: true, result: remoteWalletState() }))

    startPage(false)
    await settle()

    await fakeBrowser.storage.session.remove(snapshotKey)
    await fakeBrowser.storage.session.set({ [snapshotKey]: recreated })
    await refreshAppState()

    expect(appState.value?.snapshot).toEqual(recreated)
  })

  it('never reads a session snapshot while locked', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')
    const base = remoteWalletState()
    const locked = {
      ...base,
      vault: { ...base.vault, unlocked: false },
      wallets: [],
      activeWalletId: null,
    }

    await fakeBrowser.storage.session.set({ [snapshotKey]: walletSnapshot({ syncedAt: 10 }) })
    serve(() => ({ ok: true, result: locked }))

    const reads = vi.spyOn(fakeBrowser.storage.session, 'get')

    startPage(false)
    await refreshAppState()

    expect(appState.value?.snapshot).toBeNull()
    expect(reads).not.toHaveBeenCalled()
  })

  it('never reads a session snapshot when startPage disables snapshot loading (approval window)', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')

    await fakeBrowser.storage.session.set({ [snapshotKey]: walletSnapshot({ syncedAt: 10 }) })
    serve(() => ({ ok: true, result: remoteWalletState() }))

    const reads = vi.spyOn(fakeBrowser.storage.session, 'get')

    setLoadsSnapshots(false)
    startPage(false, false)
    await refreshAppState()

    expect(appState.value?.snapshot).toBeNull()
    expect(reads).not.toHaveBeenCalled()
  })

  it('never reads a snapshot if Saffron locks before the early app.state reply arrives', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')
    const unlocked = remoteWalletState()
    const locked = {
      ...unlocked,
      vault: { ...unlocked.vault, unlocked: false },
      wallets: [],
      activeWalletId: null,
    }

    await fakeBrowser.storage.session.set({
      [sessionKeys.dataKey]: 'key',
      [snapshotKey]: walletSnapshot({ syncedAt: 10 }),
    })

    const { held } = serve(() => 'hold')
    const reads = vi.spyOn(fakeBrowser.storage.session, 'get')

    startPage(false)
    await settle()

    await fakeBrowser.storage.session.remove(sessionKeys.dataKey)
    held[0]?.respond({ ok: true, result: unlocked })
    await settle()

    expect(reads).not.toHaveBeenCalled()

    const refreshed = refreshAppState()

    await settle()
    held[1]?.respond({ ok: true, result: locked })
    await refreshed

    expect(reads).not.toHaveBeenCalled()
    expect(appState.value?.vault.unlocked).toBe(false)
    expect(appState.value?.snapshot).toBeNull()
  })

  it('never reads a snapshot for a replaced early request', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')

    await fakeBrowser.storage.session.set({ [snapshotKey]: walletSnapshot({ syncedAt: 10 }) })

    const { held } = serve(() => 'hold')
    const reads = vi.spyOn(fakeBrowser.storage.session, 'get')

    startPage(false)
    startPage(false, false)
    held[0]?.respond({ ok: true, result: remoteWalletState() })
    await settle()

    expect(reads).not.toHaveBeenCalled()

    setLoadsSnapshots(false)
    held[1]?.respond({ ok: true, result: remoteWalletState() })
    await refreshAppState()

    expect(reads).not.toHaveBeenCalled()
  })

  it('settles startup immediately when a winning refresh commits while the losing request is still pending', async () => {
    const base = remoteWalletState()
    const locked = {
      ...base,
      vault: { ...base.vault, unlocked: false },
      wallets: [],
      activeWalletId: null,
    }
    const { held } = serve(() => 'hold')

    startPage(false)

    const initial = refreshAppState()
    const winning = refreshAppState()

    await settle()
    // Respond ONLY to the winning refresh; keep held[0] pending.
    held[1]?.respond({ ok: true, result: locked })

    await expect(winning).resolves.toBe(true)
    await expect(initial).resolves.toBe(true)
    expect(appState.value?.vault.unlocked).toBe(false)
  })

  it('does not let a slow snapshot read from an older wallet selection overwrite a newer wallet committed by a focus refresh', async () => {
    const walletB = remoteWalletState({
      wallets: [
        ...remoteWalletState().wallets,
        {
          id: 'b',
          name: 'B',
          kind: 'mnemonic',
          layout: 'lanes',
          parentWalletId: null,
          backupStep: null,
        },
        {
          id: 'c',
          name: 'C',
          kind: 'mnemonic',
          layout: 'lanes',
          parentWalletId: null,
          backupStep: null,
        },
      ],
      activeWalletId: 'b',
    })
    const walletC = { ...walletB, activeWalletId: 'c' }
    const snapB = walletSnapshot({ walletId: 'b', syncedAt: 10 })
    const snapC = walletSnapshot({ walletId: 'c', syncedAt: 20 })
    const keyB = sessionKeys.snapshot('b', 'regtest')
    const keyC = sessionKeys.snapshot('c', 'regtest')

    await fakeBrowser.storage.session.set({ [keyB]: snapB, [keyC]: snapC })

    let enteredReadB = () => {}
    const readBEntered = new Promise<void>((resolve) => {
      enteredReadB = resolve
    })
    let releaseReadB = () => {}
    const readBBlocked = new Promise<void>((resolve) => {
      releaseReadB = resolve
    })
    const originalGet = fakeBrowser.storage.session.get.bind(fakeBrowser.storage.session)

    vi.spyOn(fakeBrowser.storage.session, 'get').mockImplementation(async (keys?: unknown) => {
      if (keys === keyB) {
        enteredReadB()
        await readBBlocked
      }
      return originalGet(keys as never)
    })

    serve(() => ({ ok: true, result: walletC }))

    const selectB = applyStateFrom(async () => walletB)

    await readBEntered
    await expect(refreshAppState()).resolves.toBe(true)
    expect(appState.value?.activeWalletId).toBe('c')
    expect(appState.value?.snapshot).toEqual(snapC)

    releaseReadB()
    await expect(selectB).resolves.toBe(false)
    expect(appState.value?.activeWalletId).toBe('c')
    expect(appState.value?.snapshot).toEqual(snapC)
  })

  it('does not restore popup memory if a lock lands while reading it', async () => {
    await fakeBrowser.storage.session.set({
      [sessionKeys.popupMemory]: {
        walletId: 'first',
        network: 'regtest',
        stack: [{ name: 'home' }, { name: 'send' }],
        drafts: { bitcoin: { recipient: 'bcrt1qdraft' } },
        servers: null,
      },
    })
    serve(() => ({ ok: true, result: remoteWalletState() }))

    await refreshAppState()

    let enteredMemory = () => {}
    const memoryEntered = new Promise<void>((resolve) => {
      enteredMemory = resolve
    })
    let releaseMemory = () => {}
    const memoryBlocked = new Promise<void>((resolve) => {
      releaseMemory = resolve
    })
    const originalGet = fakeBrowser.storage.session.get.bind(fakeBrowser.storage.session)

    vi.spyOn(fakeBrowser.storage.session, 'get').mockImplementation(async (keys?: unknown) => {
      if (keys === sessionKeys.popupMemory) {
        enteredMemory()
        await memoryBlocked
      }
      return originalGet(keys as never)
    })

    const restoring = restorePopupMemory()

    await memoryEntered
    clearUnlockedState()
    // Re-unlock the same wallet and network before the stale memory read resolves.
    await refreshAppState()
    expect(appState.value?.vault.unlocked).toBe(true)

    releaseMemory()
    await restoring

    expect(currentScreen.value).toEqual({ name: 'home' })
    expect(sendDrafts.value).toEqual({})
  })

  it('invalidates a stale wallet selection when a passive refresh transitions the page from unlocked to locked', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')
    const unlocked = remoteWalletState()
    const locked = {
      ...unlocked,
      vault: { ...unlocked.vault, unlocked: false },
      wallets: [],
      activeWalletId: null,
    }

    await fakeBrowser.storage.session.set({ [snapshotKey]: walletSnapshot({ syncedAt: 10 }) })
    appState.value = { ...unlocked, snapshot: walletSnapshot({ syncedAt: 10 }) }
    serve(() => ({ ok: true, result: locked }))

    let resolveSelection = (_state: typeof unlocked) => {}
    const selectionPromise = new Promise<typeof unlocked>((resolve) => {
      resolveSelection = resolve
    })
    const reads = vi.spyOn(fakeBrowser.storage.session, 'get')

    const selection = applyStateFrom(() => selectionPromise)

    await refreshAppState()
    expect(appState.value?.vault.unlocked).toBe(false)

    resolveSelection(unlocked)
    await expect(selection).resolves.toBe(false)
    expect(reads).not.toHaveBeenCalled()
    expect(appState.value?.vault.unlocked).toBe(false)
    expect(appState.value?.snapshot).toBeNull()
  })

  it('does not strand an in-flight refresh when an explicit unlock fails', async () => {
    const base = remoteWalletState()
    const locked = {
      ...base,
      vault: { ...base.vault, unlocked: false },
      wallets: [],
      activeWalletId: null,
    }
    const { held } = serve(() => 'hold')

    const refresh = refreshAppState()

    await settle()

    const failingUnlock = applyStateFrom(async () => {
      throw new Error('Wrong password')
    })

    await expect(failingUnlock).rejects.toThrow('Wrong password')

    held[0]?.respond({ ok: true, result: locked })
    await expect(refresh).resolves.toBe(true)
    expect(appState.value?.vault.unlocked).toBe(false)
  })

  it('keeps an explicit wallet switch when a passive refresh fails during its snapshot read', async () => {
    const walletB = remoteWalletState({
      wallets: [
        ...remoteWalletState().wallets,
        {
          id: 'b',
          name: 'B',
          kind: 'mnemonic',
          layout: 'lanes',
          parentWalletId: null,
          backupStep: null,
        },
      ],
      activeWalletId: 'b',
    })
    const snapB = walletSnapshot({ walletId: 'b', syncedAt: 10 })
    const keyB = sessionKeys.snapshot('b', 'regtest')

    await fakeBrowser.storage.session.set({ [keyB]: snapB })

    let enteredReadB = () => {}
    const readBEntered = new Promise<void>((resolve) => {
      enteredReadB = resolve
    })
    let releaseReadB = () => {}
    const readBBlocked = new Promise<void>((resolve) => {
      releaseReadB = resolve
    })
    const originalGet = fakeBrowser.storage.session.get.bind(fakeBrowser.storage.session)

    vi.spyOn(fakeBrowser.storage.session, 'get').mockImplementation(async (keys?: unknown) => {
      if (keys === keyB) {
        enteredReadB()
        await readBBlocked
      }
      return originalGet(keys as never)
    })

    serve(() => ({ ok: false, error: 'Temporary failure' }))

    const selectB = applyStateFrom(async () => walletB)

    await readBEntered
    await expect(refreshAppState()).rejects.toThrow('Temporary failure')

    releaseReadB()
    await expect(selectB).resolves.toBe(true)
    expect(appState.value?.activeWalletId).toBe('b')
    expect(appState.value?.snapshot).toEqual(snapB)
  })

  it('cancels a superseded early prefetch immediately so its late reply reads no snapshot and startup does not wait for it', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')
    const unlocked = remoteWalletState()
    const locked = {
      ...unlocked,
      vault: { ...unlocked.vault, unlocked: false },
      wallets: [],
      activeWalletId: null,
    }

    await fakeBrowser.storage.session.set({
      [sessionKeys.dataKey]: 'key',
      [snapshotKey]: walletSnapshot({ syncedAt: 10 }),
    })

    const { held } = serve(() => 'hold')
    const reads = vi.spyOn(fakeBrowser.storage.session, 'get')

    startPage(false)
    await settle()

    // Lock arrives while early app.state (held[0]) is still pending.
    await fakeBrowser.storage.session.remove(sessionKeys.dataKey)

    const refresh = refreshAppState()

    await settle()
    // Respond ONLY to the fresh locked request (held[1]); keep held[0] pending initially.
    held[1]?.respond({ ok: true, result: locked })
    await expect(refresh).resolves.toBe(true)
    expect(appState.value?.vault.unlocked).toBe(false)

    // Even when held[0] eventually answers unlocked, it issues zero snapshot reads.
    held[0]?.respond({ ok: true, result: unlocked })
    await settle()
    expect(reads).not.toHaveBeenCalled()
    expect(appState.value?.snapshot).toBeNull()
  })

  it('retires an older passive refresh once an explicit wallet selection answers, so stale A cannot overwrite B', async () => {
    const walletA = remoteWalletState({ activeWalletId: 'first' })
    const walletB = remoteWalletState({
      wallets: [
        ...walletA.wallets,
        {
          id: 'b',
          name: 'B',
          kind: 'mnemonic',
          layout: 'lanes',
          parentWalletId: null,
          backupStep: null,
        },
      ],
      activeWalletId: 'b',
    })
    const keyB = sessionKeys.snapshot('b', 'regtest')
    const snapB = walletSnapshot({ walletId: 'b', syncedAt: 20 })

    await fakeBrowser.storage.session.set({ [keyB]: snapB })

    let enteredReadB = () => {}
    const readBEntered = new Promise<void>((resolve) => {
      enteredReadB = resolve
    })
    let releaseReadB = () => {}
    const readBBlocked = new Promise<void>((resolve) => {
      releaseReadB = resolve
    })
    const originalGet = fakeBrowser.storage.session.get.bind(fakeBrowser.storage.session)

    vi.spyOn(fakeBrowser.storage.session, 'get').mockImplementation(async (keys?: unknown) => {
      if (keys === keyB) {
        enteredReadB()
        await readBBlocked
      }
      return originalGet(keys as never)
    })

    const { held } = serve(() => 'hold')

    // Passive refresh for wallet A starts BEFORE wallet B selection answers.
    const olderRefresh = refreshAppState()
    const selectB = applyStateFrom(async () => walletB)

    await readBEntered
    held[0]?.respond({ ok: true, result: walletA })
    await settle()

    releaseReadB()
    await expect(selectB).resolves.toBe(true)
    await expect(olderRefresh).resolves.toBe(false)
    expect(appState.value?.activeWalletId).toBe('b')
    expect(appState.value?.snapshot).toEqual(snapB)
  })

  it('settles an awaiting restorePopupMemory immediately on lock and discards late rejection', async () => {
    serve(() => ({ ok: true, result: remoteWalletState() }))
    await refreshAppState()

    let rejectMemory = (_error: Error) => {}
    const memoryRead = new Promise<Record<string, unknown>>((_resolve, reject) => {
      rejectMemory = reject
    })

    vi.spyOn(fakeBrowser.storage.session, 'get').mockImplementationOnce(() => memoryRead)

    const restoring = restorePopupMemory()

    clearUnlockedState()
    await expect(restoring).resolves.toBeUndefined()

    rejectMemory(new Error('Storage failed after lock'))
    await settle()
  })

  it('settles an already-taken early prefetch immediately when locked while app.state is pending', async () => {
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })

    const { held } = serve(() => 'hold')

    startPage(false)

    const taken = takeAskedAppState()

    await settle()
    // held[0] is STILL pending; remove dataKey while consumer is awaiting taken.
    await fakeBrowser.storage.session.remove(sessionKeys.dataKey)
    await expect(taken).resolves.toBeNull()

    held[0]?.respond({ ok: true, result: remoteWalletState() })
    await settle()
  })

  it('detaches early listener immediately when the early snapshot get rejects', async () => {
    serve(() => ({ ok: true, result: remoteWalletState() }))
    vi.spyOn(fakeBrowser.storage.session, 'get').mockRejectedValueOnce(new Error('Storage failed'))

    startPage(false)
    await settle()

    expect(fakeBrowser.storage.session.onChanged.hasListeners()).toBe(false)
    await expect(refreshAppState()).rejects.toThrow('Storage failed')
  })

  it('propagates a winning superseding refresh failure instead of resolving blank', async () => {
    const { held } = serve(() => 'hold')

    startPage(false)

    const initial = refreshAppState()
    const winning = refreshAppState()

    winning.catch(() => undefined)
    await settle()

    held[1]?.respond({ ok: false, error: 'The stored vault is damaged' })
    held[0]?.respond({ ok: true, result: remoteWalletState() })

    await expect(initial).rejects.toThrow('The stored vault is damaged')
    expect(appState.value).toBeNull()
  })

  it('drops an obsolete startup rejection once a newer locked refresh commits', async () => {
    const base = remoteWalletState()
    const locked = {
      ...base,
      vault: { ...base.vault, unlocked: false },
      wallets: [],
      activeWalletId: null,
    }
    const { held } = serve(() => 'hold')

    startPage(false)

    const initial = refreshAppState()
    const lockedRefresh = refreshAppState()

    await settle()
    held[1]?.respond({ ok: true, result: locked })
    await expect(lockedRefresh).resolves.toBe(true)

    held[0]?.respond({ ok: false, error: 'The stored vault is damaged' })
    await expect(initial).resolves.toBe(true)
    expect(appState.value?.vault.unlocked).toBe(false)
  })

  it('discards a delayed wallet-selection reply that resolves after a lock', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')
    const unlocked = remoteWalletState()
    const locked = {
      ...unlocked,
      vault: { ...unlocked.vault, unlocked: false },
      wallets: [],
      activeWalletId: null,
    }

    await fakeBrowser.storage.session.set({ [snapshotKey]: walletSnapshot({ syncedAt: 10 }) })
    serve(() => ({ ok: true, result: locked }))

    let resolveSelection = (_state: typeof unlocked) => {}
    const selectionPromise = new Promise<typeof unlocked>((resolve) => {
      resolveSelection = resolve
    })
    const reads = vi.spyOn(fakeBrowser.storage.session, 'get')

    const selection = applyStateFrom(() => selectionPromise)

    clearUnlockedState()
    await refreshAppState()
    expect(appState.value?.vault.unlocked).toBe(false)
    expect(appState.value?.snapshot).toBeNull()

    resolveSelection(unlocked)
    await expect(selection).resolves.toBe(false)
    expect(reads).not.toHaveBeenCalled()
    expect(appState.value?.vault.unlocked).toBe(false)
    expect(appState.value?.snapshot).toBeNull()
  })

  it('keeps an explicit wallet switch when a passive focus refresh overlaps it', async () => {
    const first = remoteWalletState({ activeWalletId: 'first' })
    const second = remoteWalletState({
      wallets: [
        ...first.wallets,
        {
          id: 'second',
          name: 'Second',
          kind: 'mnemonic',
          layout: 'lanes',
          parentWalletId: null,
          backupStep: null,
        },
      ],
      activeWalletId: 'second',
    })
    const firstSnap = walletSnapshot({ walletId: 'first', syncedAt: 10 })
    const secondSnap = walletSnapshot({ walletId: 'second', syncedAt: 20 })

    await fakeBrowser.storage.session.set({
      [sessionKeys.snapshot('first', 'regtest')]: firstSnap,
      [sessionKeys.snapshot('second', 'regtest')]: secondSnap,
    })
    serve(() => ({ ok: true, result: first }))

    let resolveSelection = (_state: typeof second) => {}
    const selectionPromise = new Promise<typeof second>((resolve) => {
      resolveSelection = resolve
    })

    const selection = applyStateFrom(() => selectionPromise)

    // Focus refresh returns the old wallet while wallet.select is still in flight.
    await refreshAppState()
    expect(appState.value?.activeWalletId).toBe('first')

    resolveSelection(second)
    await expect(selection).resolves.toBe(true)
    expect(appState.value?.activeWalletId).toBe('second')
    expect(appState.value?.snapshot).toEqual(secondSnap)
  })

  it('drops an in-flight snapshot read when a lock arrives mid-read', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')
    const unlocked = remoteWalletState()
    const locked = {
      ...unlocked,
      vault: { ...unlocked.vault, unlocked: false },
      wallets: [],
      activeWalletId: null,
    }
    let enteredRead = () => {}
    const readEntered = new Promise<void>((resolve) => {
      enteredRead = resolve
    })
    let releaseRead = () => {}
    const readBlocked = new Promise<void>((resolve) => {
      releaseRead = resolve
    })
    const originalGet = fakeBrowser.storage.session.get.bind(fakeBrowser.storage.session)

    await fakeBrowser.storage.session.set({ [snapshotKey]: walletSnapshot({ syncedAt: 10 }) })
    vi.spyOn(fakeBrowser.storage.session, 'get').mockImplementation(async (keys?: unknown) => {
      enteredRead()
      await readBlocked
      return originalGet(keys as never)
    })

    const firstApply = applyStateFrom(async () => unlocked)

    await readEntered
    clearUnlockedState()
    const lockApply = applyStateFrom(async () => locked)

    await expect(lockApply).resolves.toBe(true)
    expect(appState.value?.vault.unlocked).toBe(false)
    expect(appState.value?.snapshot).toBeNull()

    releaseRead()
    await expect(firstApply).resolves.toBe(false)
    expect(appState.value?.vault.unlocked).toBe(false)
    expect(appState.value?.snapshot).toBeNull()
  })

  it('repeats a session snapshot read if storage changes while the read is in flight', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')
    const initial = walletSnapshot({ syncedAt: 10 })
    const updated = walletSnapshot({ syncedAt: 20 })
    const originalGet = fakeBrowser.storage.session.get.bind(fakeBrowser.storage.session)
    let calls = 0

    await fakeBrowser.storage.session.set({ [snapshotKey]: initial })
    vi.spyOn(fakeBrowser.storage.session, 'get').mockImplementation(async (keys?: unknown) => {
      calls += 1
      const firstResult = await originalGet(keys as never)

      if (calls === 1) {
        await fakeBrowser.storage.session.set({ [snapshotKey]: updated })
      }

      return firstResult
    })

    await expect(applyStateFrom(async () => remoteWalletState())).resolves.toBe(true)
    expect(calls).toBe(2)
    expect(appState.value?.snapshot).toEqual(updated)
  })

  it('performs only two reads when one write lands during the early snapshot prefetch', async () => {
    const snapshotKey = sessionKeys.snapshot('first', 'regtest')
    const initial = walletSnapshot({ syncedAt: 10 })
    const updated = walletSnapshot({ syncedAt: 20 })
    const originalGet = fakeBrowser.storage.session.get.bind(fakeBrowser.storage.session)
    let calls = 0

    await fakeBrowser.storage.session.set({ [snapshotKey]: initial })
    vi.spyOn(fakeBrowser.storage.session, 'get').mockImplementation(async (keys?: unknown) => {
      calls += 1
      const result = await originalGet(keys as never)

      if (calls === 1) await fakeBrowser.storage.session.set({ [snapshotKey]: updated })

      return result
    })
    serve(() => ({ ok: true, result: remoteWalletState() }))

    startPage(false)
    await settle()
    await refreshAppState()

    expect(calls).toBe(2)
    expect(appState.value?.snapshot).toEqual(updated)
  })
})
