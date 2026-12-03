import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { pageKeys } from '../src/shared/storage-keys'
import { HomeScreen } from '../src/ui/pages/popup/home/home-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import {
  buttonNamed,
  click,
  screen,
  serve,
  show,
  snapshotInscription,
  snapshotUtxo,
  walletState,
} from './popup-render'

const inscribed = snapshotUtxo({
  address: 'bcrt1pordinals',
  role: 'ordinals',
  inscriptionCount: 1,
})

function tabNames(): string[] {
  return [...screen().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent ?? '')
}

function selectedTab(): string | null | undefined {
  return screen().querySelector('[role="tab"][aria-selected="true"]')?.textContent
}

beforeEach(() => {
  fakeBrowser.reset()
  localStorage.clear()
  resetSyncTracking()
  serve(() => 'hold')
})

afterEach(async () => {
  await show(null)
  appState.value = null
})

describe("Home's Activity tab", () => {
  it('is marked while a transaction waits to confirm, whichever tab is open', async () => {
    const waiting = {
      txid: 'a'.repeat(64),
      netValue: '1000',
      confirmations: 0,
      blockHeight: null,
      blockTime: null,
      bump: null,
    }

    appState.value = walletState({ utxos: [snapshotUtxo()], activity: [waiting] })

    await show(h(HomeScreen, {}))

    expect(tabNames()).toEqual(['Activity has a pending transaction', 'Coins'])

    await click(buttonNamed('Coins'))

    expect(selectedTab()).toBe('Coins')
    expect(tabNames()).toEqual(['Activity has a pending transaction', 'Coins'])

    await act(() => {
      appState.value = walletState({
        utxos: [snapshotUtxo()],
        activity: [{ ...waiting, confirmations: 1, blockTime: 1 }],
        syncedAt: 2,
      })
    })

    expect(tabNames()).toEqual(['Activity', 'Coins'])
  })
})

describe("Home's Inscriptions tab", () => {
  it('keeps the tab Home showed last while a wallet has no snapshot yet', async () => {
    localStorage.setItem(pageKeys.homeTab, 'inscriptions')
    appState.value = { ...walletState(), snapshot: null }

    await show(h(HomeScreen, {}))

    expect(selectedTab()).toBe('Activity')
    expect(localStorage.getItem(pageKeys.homeTab)).toBe('inscriptions')
  })

  it('stays hidden for a wallet without inscriptions, which opens on Activity', async () => {
    localStorage.setItem(pageKeys.homeTab, 'inscriptions')
    appState.value = walletState({ utxos: [snapshotUtxo()] })

    await show(h(HomeScreen, {}))

    expect(tabNames()).toEqual(['Activity', 'Coins'])
    expect(selectedTab()).toBe('Activity')
    expect(screen().querySelector('[aria-label="Inscriptions"]')).toBeNull()
  })

  it('shows last for a wallet with an inscription, and opens there when it was shown last', async () => {
    appState.value = walletState({ utxos: [inscribed], inscriptions: [snapshotInscription()] })

    await show(h(HomeScreen, {}))

    expect(tabNames()).toEqual(['Activity', 'Coins', 'Inscriptions'])
    expect(selectedTab()).toBe('Activity')

    await click(buttonNamed('Inscriptions'))
    await show(null)
    await show(h(HomeScreen, {}))

    expect(selectedTab()).toBe('Inscriptions')
    expect(screen().querySelectorAll('[aria-label="Inscriptions"] li')).toHaveLength(1)
  })

  it('goes, leaving Activity open for good, when the last inscription leaves the wallet', async () => {
    appState.value = walletState({ utxos: [inscribed], inscriptions: [snapshotInscription()] })

    await show(h(HomeScreen, {}))
    await click(buttonNamed('Inscriptions'))
    await act(() => {
      appState.value = walletState({ utxos: [], inscriptions: [], syncedAt: 2 })
    })

    expect(tabNames()).toEqual(['Activity', 'Coins'])
    expect(selectedTab()).toBe('Activity')
    expect(screen().querySelector('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBe(
      screen().querySelector('[role="tab"][aria-selected="true"]')?.id,
    )
    expect(screen().textContent).toContain('No transactions yet')
    expect(localStorage.getItem(pageKeys.homeTab)).toBe('activity')

    await act(() => {
      appState.value = walletState({
        utxos: [inscribed],
        inscriptions: [snapshotInscription()],
        syncedAt: 3,
      })
    })

    expect(tabNames()).toEqual(['Activity', 'Coins', 'Inscriptions'])
    expect(selectedTab()).toBe('Activity')
  })
})
