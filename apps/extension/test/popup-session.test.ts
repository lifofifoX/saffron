import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { OperationRequest, OperationResponse } from '../src/messaging/operations'
import { sessionKeys } from '../src/shared/storage-keys'
import type { AppState, WalletSnapshot } from '../src/shared/wallet-types'
import { watchLock } from '../src/ui/session/lock'
import { appState, snapshot, syncError, syncing, syncWallet } from '../src/ui/stores/app'
import { currentScreen, goBack, navigate, resetTo } from '../src/ui/stores/navigation'
import { startDraft, walletDraft, watchWalletDraft } from '../src/ui/stores/wallet-draft'

type PendingRequest = {
  request: OperationRequest
  respond: (response: OperationResponse) => void
}

const lockedState: AppState = {
  vault: { exists: true, unlocked: false, hasPassword: true, passkeys: [] },
  settings: {
    network: 'regtest',
    autoLockMinutes: 15,
    toolbarOpens: 'popup',
    endpoints: {},
    trustedPortals: [],
    defaultPortal: null,
    collections: true,
    inscriptionAddresses: 'primary',
  },
  wallets: [],
  activeWalletId: null,
  snapshot: null,
  coinLabels: {},
  stalledInscriptions: [],
  primaryOrdinalsAddress: null,
  addressBook: [],
}

function unlockedState(activeWalletId: string): AppState {
  return {
    ...lockedState,
    vault: { ...lockedState.vault, unlocked: true },
    wallets: ['first', 'second'].map((id) => ({
      id,
      name: id,
      kind: 'mnemonic',
      layout: 'lanes',
      parentWalletId: null,
      backupStep: null,
    })),
    activeWalletId,
  }
}

function walletSnapshot(walletId: string, syncedAt = 1): WalletSnapshot {
  return {
    walletId,
    network: 'regtest',
    syncedAt,
    tipHeight: 100,
    tipMedianTime: 1_700_000_000,
    balances: { total: '0', available: '0', pending: '0', protected: '0' },
    utxos: [],
    inscriptions: [],
    activity: [],
    moreActivity: false,
    refresh: null,
    collections: null,
    miniscriptPolicy: null,
  }
}

function captureRequests(): PendingRequest[] {
  const pending: PendingRequest[] = []

  fakeBrowser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const request = message as OperationRequest

    if (request.operation === 'app.state') {
      sendResponse({ ok: true, result: lockedState })
      return true
    }

    pending.push({ request, respond: sendResponse })

    return true
  })

  return pending
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
}

describe('popup lock watcher', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetTo({ name: 'home' })
    appState.value = unlockedState('first')
  })

  it('drops the wallet draft and screen when the session key is removed', async () => {
    captureRequests()
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    startDraft('import-mnemonic', { mnemonic: 'secret words', passphrase: 'secret' })
    navigate({ name: 'import-wallet', source: 'import-mnemonic' })
    watchLock()

    await fakeBrowser.storage.session.clear()
    await settle()

    expect(walletDraft.value).toBeNull()
    expect(currentScreen.value).toEqual({ name: 'home' })
    expect(appState.value).toEqual(lockedState)
  })

  it('keeps nothing of the unlocked state but its vault and settings, before the locked one is read', async () => {
    fakeBrowser.runtime.onMessage.addListener(() => true)
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    appState.value = { ...unlockedState('first'), added: 'of the wallet' } as AppState
    watchLock()

    await fakeBrowser.storage.session.clear()
    await settle()

    expect(appState.value).toEqual(lockedState)
  })

  it('ignores a new session key', async () => {
    startDraft('import-private-key', { privateKey: 'secret' })
    watchLock()

    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })

    expect(walletDraft.value?.privateKey).toBe('secret')
  })

  it('does not dismiss onboarding when creating the first vault writes the session key', async () => {
    const noVaultState: AppState = {
      ...lockedState,
      vault: { ...lockedState.vault, exists: false, unlocked: false },
    }
    const createdState: AppState = {
      ...noVaultState,
      vault: { ...noVaultState.vault, exists: true, unlocked: true },
    }

    fakeBrowser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if ((message as OperationRequest).operation === 'app.state') {
        sendResponse({ ok: true, result: createdState })
      }
      return true
    })

    appState.value = noVaultState
    startDraft('import-private-key', { privateKey: 'secret' })
    navigate({ name: 'set-password' })
    watchLock()

    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    await settle()

    expect(currentScreen.value).toEqual({ name: 'set-password' })
    expect(walletDraft.value?.privateKey).toBe('secret')
  })
})

describe('wallet draft', () => {
  it('drops a typed secret once Back leaves onboarding, and keeps it inside', () => {
    resetTo({ name: 'wallets' })

    const stop = watchWalletDraft()

    startDraft('import-private-key', { privateKey: 'secret' })
    navigate({ name: 'welcome' })
    navigate({ name: 'import-wallet', source: 'import-private-key' })
    goBack()

    expect(walletDraft.value?.privateKey).toBe('secret')

    goBack()

    expect(walletDraft.value).toBeNull()
    stop()
  })
})

describe('wallet sync', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    appState.value = unlockedState('first')
  })

  it('syncs a newly selected wallet while the previous sync is still running', async () => {
    const pending = captureRequests()

    syncWallet()
    syncWallet()
    await settle()
    expect(pending).toHaveLength(1)

    appState.value = unlockedState('second')
    syncWallet()
    await settle()
    expect(pending).toHaveLength(2)
    expect(syncing.value).toBe(true)

    pending[0]?.respond({ ok: false, error: 'esplora is down' })
    await settle()
    expect(syncError.value).toBeNull()
    expect(syncing.value).toBe(true)

    pending[1]?.respond({ ok: true, result: walletSnapshot('second') })
    await settle()
    expect(syncing.value).toBe(false)
    expect(snapshot.value?.walletId).toBe('second')
  })

  it('syncs right after unlocking while a sync from before the lock is still running', async () => {
    const pending = captureRequests()

    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    watchLock()
    syncWallet()
    await settle()

    await fakeBrowser.storage.session.clear()
    await settle()
    appState.value = unlockedState('first')
    syncWallet()
    await settle()
    expect(pending).toHaveLength(2)

    pending[0]?.respond({ ok: false, error: 'Saffron is locked' })
    await settle()
    expect(syncError.value).toBeNull()
    expect(syncing.value).toBe(true)

    pending[1]?.respond({ ok: true, result: walletSnapshot('first') })
    await settle()
    expect(syncing.value).toBe(false)
    expect(snapshot.value?.walletId).toBe('first')
  })

  it('hides the previous wallet sync error after switching wallets', async () => {
    const pending = captureRequests()

    syncWallet()
    await settle()
    pending[0]?.respond({ ok: false, error: 'esplora is down' })
    await settle()
    expect(syncError.value).toBe('esplora is down')

    appState.value = unlockedState('second')
    expect(syncError.value).toBeNull()
  })

  it('drops a wallet sync error after switching away and back', async () => {
    const pending = captureRequests()

    syncWallet()
    await settle()
    pending[0]?.respond({ ok: false, error: 'esplora is down' })
    await settle()
    expect(syncError.value).toBe('esplora is down')

    appState.value = unlockedState('second')
    appState.value = unlockedState('first')
    expect(syncError.value).toBeNull()
  })

  it('keeps the active wallet sync error when the previous wallet sync fails late', async () => {
    const pending = captureRequests()

    syncWallet()
    await settle()
    appState.value = unlockedState('second')
    syncWallet()
    await settle()
    pending[1]?.respond({ ok: false, error: 'second wallet sync failed' })
    await settle()
    pending[0]?.respond({ ok: false, error: 'first wallet sync failed' })
    await settle()
    expect(syncError.value).toBe('second wallet sync failed')

    appState.value = unlockedState('first')
    expect(syncError.value).toBeNull()
  })

  it('clears the sync error once a later sync succeeds', async () => {
    const pending = captureRequests()

    syncWallet()
    await settle()
    pending[0]?.respond({ ok: false, error: 'esplora is down' })
    await settle()
    expect(syncError.value).toBe('esplora is down')

    syncWallet()
    await settle()
    expect(syncError.value).toBe('esplora is down')

    pending[1]?.respond({ ok: true, result: walletSnapshot('first') })
    await settle()
    expect(syncError.value).toBeNull()
  })
})
