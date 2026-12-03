import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { AppState } from '../src/shared/wallet-types'
import { watchFocus } from '../src/ui/session/focus'
import { appState, refreshAppState } from '../src/ui/stores/app'
import { navigate, resetTo, screenStack } from '../src/ui/stores/navigation'
import { surface } from '../src/ui/stores/surface'
import { clearDraft, startDraft, walletDraft } from '../src/ui/stores/wallet-draft'
import { remoteWalletState, serve, settle, walletState } from './popup-render'

watchFocus()

async function focusWith(state: AppState): Promise<void> {
  serve(() => ({ ok: true, result: state }))
  window.dispatchEvent(new window.Event('focus'))
  await settle()
}

function lockedState(): AppState {
  const state = walletState()

  return { ...state, vault: { ...state.vault, unlocked: false }, activeWalletId: null }
}

describe('a page back in focus', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetTo({ name: 'home' })
  })

  afterEach(() => {
    surface.value = 'popup'
    clearDraft()
  })

  it('shows a wallet another page added, from Home', async () => {
    const added = walletState()

    added.wallets.push({
      id: 'ledger',
      name: 'Ledger',
      kind: 'ledger',
      layout: 'lanes',
      parentWalletId: null,
      backupStep: null,
    })
    added.activeWalletId = 'ledger'
    appState.value = walletState()
    navigate({ name: 'wallets' })
    navigate({ name: 'welcome' })

    await focusWith(added)

    expect(appState.value?.wallets.map((wallet) => wallet.id)).toEqual(['first', 'ledger'])
    expect(screenStack.value).toEqual([{ name: 'home' }])
  })

  it('keeps the screens when nothing changed', async () => {
    appState.value = walletState()
    navigate({ name: 'send' })

    await focusWith(walletState())

    expect(screenStack.value.map((screen) => screen.name)).toEqual(['home', 'send'])
  })

  it('takes the Ledger tab back to Connect a Ledger after an unlock elsewhere', async () => {
    surface.value = 'tab'
    appState.value = lockedState()

    await focusWith(walletState())

    expect(screenStack.value).toEqual([{ name: 'connect-ledger' }])
    expect(walletDraft.value?.source).toBe('ledger')
  })

  it('stays put while still locked', async () => {
    surface.value = 'tab'
    resetTo({ name: 'connect-ledger' })
    appState.value = lockedState()

    await focusWith(lockedState())

    expect(screenStack.value).toEqual([{ name: 'connect-ledger' }])
    expect(walletDraft.value).toBeNull()
  })

  it('still returns to Home when an ordinary refresh supersedes the focus refresh and commits another wallet', async () => {
    const switched = remoteWalletState({
      wallets: [
        ...remoteWalletState().wallets,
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

    appState.value = walletState()
    navigate({ name: 'receive' })

    const { held } = serve(() => 'hold')

    window.dispatchEvent(new window.Event('focus'))

    const ordinary = refreshAppState()

    await settle()
    held[0]?.respond({ ok: true, result: switched })
    held[1]?.respond({ ok: true, result: switched })
    await ordinary
    await settle()

    expect(appState.value?.activeWalletId).toBe('second')
    expect(screenStack.value).toEqual([{ name: 'home' }])
  })

  it('does not dismiss first-vault onboarding when focus arrives as the vault is created', async () => {
    const noVault: AppState = {
      ...lockedState(),
      vault: { exists: false, unlocked: false, hasPassword: false, passkeys: [] },
    }
    const created = remoteWalletState({ wallets: [], activeWalletId: null })

    appState.value = noVault
    startDraft('import-private-key', { privateKey: 'secret' })
    navigate({ name: 'set-password' })

    serve(() => ({ ok: true, result: created }))
    window.dispatchEvent(new window.Event('focus'))
    await settle()

    expect(screenStack.value.map((screen) => screen.name)).toEqual(['home', 'set-password'])
    expect(walletDraft.value?.privateKey).toBe('secret')
  })
})
