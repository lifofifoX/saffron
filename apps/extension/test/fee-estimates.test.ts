import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { HomeScreen } from '../src/ui/pages/popup/home/home-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { estimateFees, recentFeeOptions } from '../src/ui/stores/fee-estimates'
import { feeOptions, requestsFor, serve, settle, show, walletState } from './popup-render'

const secondMilliseconds = 1_000

beforeEach(() => {
  fakeBrowser.reset()
  resetSyncTracking()
  appState.value = walletState()
})

afterEach(async () => {
  vi.useRealTimers()
  await show(null)
})

async function syncLands(syncedAt: number): Promise<void> {
  await act(() => {
    appState.value = walletState({ syncedAt })
  })
  await settle()
}

describe("Send's fee rates", () => {
  it('come from one read for everyone who asks while it is under way', async () => {
    const { requests, held } = serve(() => 'hold')
    const asked = [estimateFees(), estimateFees()]

    await settle()
    held[0]?.respond({ ok: true, result: feeOptions })

    expect(await Promise.all(asked)).toEqual([feeOptions, feeOptions])
    expect(requestsFor(requests, 'fees.estimate')).toBe(1)

    estimateFees()
    await settle()

    expect(requestsFor(requests, 'fees.estimate')).toBe(2)
  })

  it('are read again by the next to ask once a read has failed', async () => {
    let fails = true
    const { requests } = serve(() =>
      fails ? { ok: false, error: 'Esplora did not answer' } : { ok: true, result: feeOptions },
    )

    await expect(estimateFees()).rejects.toThrow('Esplora did not answer')

    fails = false

    expect(await estimateFees()).toEqual(feeOptions)
    expect(requestsFor(requests, 'fees.estimate')).toBe(2)
  })

  it('are read ahead as Home opens and after its syncs, so they stay fresh while it is open', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })

    const { requests } = serve((request) => {
      if (request.operation === 'fees.estimate') return { ok: true, result: feeOptions }

      return 'hold'
    })

    await show(h(HomeScreen, {}))
    await settle()

    expect(requestsFor(requests, 'fees.estimate')).toBe(1)

    vi.advanceTimersByTime(2 * secondMilliseconds)
    await syncLands(2)

    expect(requestsFor(requests, 'fees.estimate')).toBe(1)

    vi.advanceTimersByTime(30 * secondMilliseconds)
    await syncLands(3)

    expect(requestsFor(requests, 'fees.estimate')).toBe(2)

    vi.advanceTimersByTime(59 * secondMilliseconds)

    expect(recentFeeOptions()).toEqual(feeOptions)
  })
})
