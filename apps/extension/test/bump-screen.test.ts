import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { PendingBump } from '../src/shared/wallet-types'
import { BumpScreen } from '../src/ui/pages/popup/send/bump-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { feeOptions, screen, serve, settle, show, walletState } from './popup-render'

const txid = 'd'.repeat(64)

function showBump(bump: PendingBump) {
  appState.value = walletState({
    activity: [{ txid, netValue: '0', confirmations: 0, blockHeight: null, blockTime: null, bump }],
  })

  return show(h(BumpScreen, { kind: bump.speedUp, txid }))
}

describe('Bump screen', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    serve((request) => {
      if (request.operation === 'fees.estimate') return { ok: true, result: feeOptions }
      if (request.operation === 'wallet.sync') return 'hold'

      return { ok: false, error: 'Not reviewed in this test.' }
    })
  })

  afterEach(async () => {
    await show(null)
    appState.value = null
  })

  it('shows what the transaction pays now', async () => {
    await showBump({ feeRate: 2, withParent: false, speedUp: 'speed-up', cancellable: true })
    await settle()

    expect(screen().querySelector('[data-testid="bump-stuck-rate"]')?.textContent).toBe(
      'Now it pays 2 sat/vB.',
    )
  })

  it('rates a child together with the transaction it pays for', async () => {
    await showBump({ feeRate: 4.5, withParent: true, speedUp: 'speed-up', cancellable: false })
    await settle()

    expect(screen().querySelector('[data-testid="bump-stuck-rate"]')?.textContent).toBe(
      'Now it pays 4.5 sat/vB together with the transaction it pays for.',
    )
  })
})
