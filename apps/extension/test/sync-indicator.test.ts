import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { quietSyncMilliseconds, SyncIndicator } from '../src/ui/components/sync-indicator'
import { appState, resetSyncTracking, syncWallet } from '../src/ui/stores/app'
import { screen, serve, show, walletSnapshot, walletState } from './popup-render'

async function wait(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

// The ring that turns while a slow sync runs, drawn for the eye only.
function ring(): Element | null {
  return screen().querySelector('[role="status"] [aria-hidden="true"]')
}

describe('SyncIndicator', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })

  afterEach(async () => {
    vi.useRealTimers()
    await show(null)
  })

  it('stays quiet through a quick sync and shows a slow one until it ends', async () => {
    const { held } = serve(() => 'hold')

    await show(h(SyncIndicator, {}))

    await act(() => {
      syncWallet()
    })
    await wait(quietSyncMilliseconds - 1)
    expect(screen().textContent).toBe('')
    expect(ring()).toBeNull()

    await wait(1)
    expect(screen().textContent).toBe('Syncing')
    expect(ring()).not.toBeNull()

    held.shift()?.respond({ ok: true, result: walletSnapshot({ syncedAt: 2 }) })
    await wait(0)
    expect(screen().textContent).toBe('')
    expect(ring()).toBeNull()

    await act(() => {
      syncWallet()
    })
    await wait(quietSyncMilliseconds - 1)
    held.shift()?.respond({ ok: true, result: walletSnapshot({ syncedAt: 3 }) })
    await wait(quietSyncMilliseconds)
    expect(screen().textContent).toBe('')
  })
})
