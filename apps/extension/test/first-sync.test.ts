import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { HomeScreen } from '../src/ui/pages/popup/home/home-screen'
import { SendScreen } from '../src/ui/pages/popup/send/send-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import {
  buttonNamed,
  click,
  feeOptions,
  screen,
  serve,
  settle,
  show,
  syncingPlaceholder,
  walletState,
} from './popup-render'

// After the browser restarts, or after switching wallets or importing one, session storage
// has no snapshot.
describe('before the first sync of a wallet', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = { ...walletState(), snapshot: null }
    serve((request) =>
      request.operation === 'wallet.sync' ? 'hold' : { ok: true, result: feeOptions },
    )
  })

  afterEach(async () => {
    await show(null)
  })

  it('shows each Home tab as syncing, not as empty', async () => {
    await show(h(HomeScreen, {}))
    await settle()

    expect(buttonNamed('Inscriptions')).toBeUndefined()

    for (const tab of ['Activity', 'Coins']) {
      await click(buttonNamed(tab))

      expect(syncingPlaceholder()?.textContent).toBe('Syncing')
      expect(screen().textContent).not.toMatch(/No (transactions|coins) yet/)
    }
  })

  it('shows no available amount on Send', async () => {
    await show(h(SendScreen, {}))
    await settle()

    expect(screen().textContent).not.toContain('Available')
  })
})
