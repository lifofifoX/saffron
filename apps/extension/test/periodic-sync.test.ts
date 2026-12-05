import { type ComponentChild, h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { maximumSyncAgeMilliseconds } from '../src/shared/sync-age'
import { syncIntervals } from '../src/ui/hooks/periodic-sync'
import { HomeScreen } from '../src/ui/pages/popup/home/home-screen'
import { ReceiveScreen } from '../src/ui/pages/popup/receive-screen'
import { RefreshScreen } from '../src/ui/pages/popup/send/refresh-screen'
import { SendInscriptionScreen } from '../src/ui/pages/popup/send/send-inscription-screen'
import { SendScreen } from '../src/ui/pages/popup/send/send-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { clearSendDrafts } from '../src/ui/stores/send-draft'
import {
  feeOptions,
  requestsFor,
  serve,
  settle,
  show,
  showBeforeAFrame,
  snapshotInscription,
  walletSnapshot,
  walletState,
} from './popup-render'

const inscription = snapshotInscription()
let lastRequests: ReturnType<typeof serve>['requests'] = []

async function syncsAfter(view: ComponentChild, milliseconds: number): Promise<number> {
  let syncedAt = 1
  const { requests } = serve((request) => {
    if (request.operation === 'fees.estimate') return { ok: true, result: feeOptions }
    if (request.operation !== 'wallet.sync') return 'hold'

    syncedAt += 1

    return { ok: true, result: walletSnapshot({ syncedAt, inscriptions: [inscription] }) }
  })

  lastRequests = requests
  await show(view)
  await settle()
  await act(() => {
    vi.advanceTimersByTime(milliseconds)
  })
  await settle()

  return requestsFor(requests, 'wallet.sync')
}

describe('syncing while a screen is open', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    appState.value = walletState({ inscriptions: [inscription] })
  })

  afterEach(async () => {
    await show(null)
    clearSendDrafts()
    vi.useRealTimers()
  })

  it('syncs as the screen is put on the page, before a frame is drawn', async () => {
    const { requests } = serve(() => 'hold')

    vi.useFakeTimers()
    await showBeforeAFrame(h(HomeScreen, {}))

    expect(requestsFor(requests, 'wallet.sync')).toBe(1)
  })

  it('keeps every send screen within the sync age a send accepts', () => {
    expect(syncIntervals.sending).toBeLessThan(maximumSyncAgeMilliseconds)
  })

  it.each([
    ['Send', () => h(SendScreen, {})],
    [
      'Send inscription',
      () => h(SendInscriptionScreen, { inscriptionId: inscription.id, preset: null }),
    ],
    ['Refresh', () => h(RefreshScreen, { pathIndex: 0 })],
  ])('syncs %s again before a send would need a newer sync', async (_name, view) => {
    expect(await syncsAfter(view(), syncIntervals.sending)).toBe(2)
  })

  it('syncs Receive as often as a screen that builds a send', async () => {
    expect(syncIntervals.receiving).toBe(syncIntervals.sending)
    expect(await syncsAfter(h(ReceiveScreen, {}), syncIntervals.receiving)).toBe(2)
  })

  it('leaves Home at its slower pace', async () => {
    expect(await syncsAfter(h(HomeScreen, {}), syncIntervals.sending)).toBe(1)
    expect(syncIntervals.browsing).toBe(30_000)
  })

  it('skips its turns while the page is out of sight, and syncs when it is back', async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })

    expect(await syncsAfter(h(HomeScreen, {}), syncIntervals.browsing * 2 + 20_000)).toBe(1)

    Reflect.deleteProperty(document, 'hidden')
    await act(() => {
      document.dispatchEvent(new window.Event('visibilitychange'))
    })
    await settle()

    expect(requestsFor(lastRequests, 'wallet.sync')).toBe(2)

    await act(() => {
      vi.advanceTimersByTime(syncIntervals.browsing - 1)
    })
    await settle()

    expect(requestsFor(lastRequests, 'wallet.sync')).toBe(2)
  })

  it('syncs nothing extra on coming back when it skipped no turn', async () => {
    expect(await syncsAfter(h(HomeScreen, {}), 0)).toBe(1)

    await act(() => {
      document.dispatchEvent(new window.Event('visibilitychange'))
    })
    await settle()

    expect(requestsFor(lastRequests, 'wallet.sync')).toBe(1)
  })
})
