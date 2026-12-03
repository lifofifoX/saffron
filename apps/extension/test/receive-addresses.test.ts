import { gapLimit } from '@saffron/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { sessionKeys } from '../src/shared/storage-keys'
import type { AppState, ShownPaymentAddress } from '../src/shared/wallet-types'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import {
  currentReceiveContext,
  isCurrentReceiveContext,
  isSameReceiveWallet,
  namesShownAddress,
  startReceiveChange,
  watchShownAddress,
} from '../src/ui/stores/receive-addresses'
import { receiveAddresses, walletState } from './popup-render'

const answer = receiveAddresses()

function secondWallet(): AppState {
  const state = walletState({ walletId: 'second' })
  const [first] = state.wallets

  if (!first) throw new Error('No wallet')

  return {
    ...state,
    wallets: [first, { ...first, id: 'second', name: 'second' }],
    activeWalletId: 'second',
  }
}

function locked(): AppState {
  const state = walletState()

  return { ...state, vault: { ...state.vault, unlocked: false } }
}

function onMainnet(): AppState {
  const state = walletState({ network: 'mainnet' })

  return { ...state, settings: { ...state.settings, network: 'mainnet' } }
}

describe('a receive address read', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState()
  })

  it('accepts a read until another sync lands or this page starts changing the addresses', () => {
    const initial = currentReceiveContext()
    expect(isCurrentReceiveContext(initial)).toBe(true)

    appState.value = walletState({ syncedAt: 2 })
    expect(isCurrentReceiveContext(initial)).toBe(false)

    const afterSync = currentReceiveContext()
    const change = startReceiveChange()
    expect(isCurrentReceiveContext(afterSync)).toBe(false)
    expect(isCurrentReceiveContext(change)).toBe(true)
    expect(isSameReceiveWallet(afterSync)).toBe(true)
  })

  it('recognises its wallet after a sync landed, but not another wallet, network or session', () => {
    const asked = currentReceiveContext()

    appState.value = walletState({ syncedAt: 2 })

    expect(isSameReceiveWallet(asked)).toBe(true)

    appState.value = secondWallet()

    expect(isSameReceiveWallet(asked)).toBe(false)

    appState.value = onMainnet()

    expect(isSameReceiveWallet(asked)).toBe(false)

    appState.value = locked()

    expect(isSameReceiveWallet(asked)).toBe(false)

    resetSyncTracking()
    appState.value = walletState()

    expect(isSameReceiveWallet(asked)).toBe(false)
  })

  async function hearShown(overrides: Partial<ShownPaymentAddress>) {
    const told: ShownPaymentAddress = {
      walletId: 'first',
      network: 'regtest',
      paymentIndex: answer.paymentIndex,
      ...overrides,
    }

    await fakeBrowser.storage.session.set({ [sessionKeys.shownPaymentAddress]: told })
  }

  it('accepts the shown payment address or a later one, for the active wallet and session', async () => {
    watchShownAddress()
    await hearShown({ paymentIndex: answer.paymentIndex + 1, walletId: 'another-wallet' })
    expect(namesShownAddress(answer)).toBe(true)

    const next = answer.paymentIndex + 1
    await hearShown({ paymentIndex: next })
    expect(namesShownAddress(answer)).toBe(false)
    expect(namesShownAddress(receiveAddresses({ paymentIndex: next }))).toBe(true)
    expect(namesShownAddress(receiveAddresses({ paymentIndex: next + 1 }))).toBe(true)

    resetSyncTracking()
    expect(namesShownAddress(answer)).toBe(true)
  })

  it('withdraws the fresh address when its confirmation window narrows without an index change', async () => {
    const available = receiveAddresses({ paymentIndex: gapLimit })
    const unavailable = receiveAddresses({ paymentIndex: gapLimit, payment: null })

    watchShownAddress()
    await hearShown({ paymentIndex: gapLimit, lastRecoverableIndex: gapLimit })
    expect(namesShownAddress(available)).toBe(true)
    expect(namesShownAddress(unavailable)).toBe(false)

    await hearShown({ paymentIndex: gapLimit, lastRecoverableIndex: gapLimit - 1 })
    expect(namesShownAddress(available)).toBe(false)
    expect(namesShownAddress(unavailable)).toBe(true)
  })
})
