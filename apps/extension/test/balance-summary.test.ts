import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { BalanceSummary } from '../src/ui/pages/popup/home/balance-summary'
import { appState } from '../src/ui/stores/app'
import { screen, show, walletState } from './popup-render'

beforeEach(() => {
  fakeBrowser.reset()
  appState.value = walletState()
})

afterEach(async () => {
  await show(null)
})

describe("Home's balance", () => {
  const shown = (part: string) =>
    screen().querySelector(`[data-testid="${part}-balance"]`)?.textContent

  it('shows the total alone while all of it can be spent', async () => {
    appState.value = walletState({
      balances: { total: '50000000', available: '50000000', pending: '0', protected: '0' },
    })
    await show(h(BalanceSummary, {}))

    expect(shown('total')).toBe('0.5BTC')
    expect(shown('available')).toBeUndefined()
    expect(shown('pending')).toBeUndefined()
    expect(shown('protected')).toBeUndefined()
  })

  it('shows what can be spent beside what is pending or protected, each only while there is some', async () => {
    appState.value = walletState({
      balances: { total: '50010000', available: '50000000', pending: '0', protected: '10000' },
    })
    await show(h(BalanceSummary, {}))

    expect(shown('available')).toBe('0.5')
    expect(shown('pending')).toBeUndefined()
    expect(shown('protected')).toBe('0.0001')

    await act(() => {
      appState.value = walletState({
        balances: {
          total: '51210000',
          available: '50000000',
          pending: '1200000',
          protected: '10000',
        },
      })
    })

    expect(shown('available')).toBe('0.5')
    expect(shown('pending')).toBe('0.012')
    expect(shown('protected')).toBe('0.0001')
  })

  it('shows an available balance of nothing while the rest is kept', async () => {
    appState.value = walletState({
      balances: { total: '10000', available: '0', pending: '0', protected: '10000' },
    })
    await show(h(BalanceSummary, {}))

    expect(shown('available')).toBe('0')
    expect(shown('protected')).toBe('0.0001')
  })

  it('shows what can be spent by itself when dust is the rest of the total', async () => {
    appState.value = walletState({
      balances: { total: '50000300', available: '50000000', pending: '0', protected: '0' },
    })
    await show(h(BalanceSummary, {}))

    expect(shown('total')).toBe('0.500003BTC')
    expect(shown('available')).toBe('0.5')
    expect(shown('pending')).toBeUndefined()
    expect(shown('protected')).toBeUndefined()
  })
})
