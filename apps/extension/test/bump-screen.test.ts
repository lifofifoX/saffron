import type { FeeOptions } from '@saffron/chain'
import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { PendingBump, StuckBump } from '../src/shared/wallet-types'
import {
  beatsStuckRate,
  bumpPresets,
  minimumStepRate,
  stepBumpRate,
  suggestedBumpRate,
} from '../src/ui/format/bump-rate'
import { BumpScreen } from '../src/ui/pages/popup/send/bump-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { forgetFeeEstimates } from '../src/ui/stores/fee-estimates'
import {
  buttonLabelled,
  buttonNamed,
  click,
  feeOptions,
  screen,
  serve,
  settle,
  show,
  submitEvent,
  typeInto,
  walletState,
} from './popup-render'

const txid = 'd'.repeat(64)

function showBump(bump: PendingBump, options: { kind?: StuckBump; netValue?: string } = {}) {
  appState.value = walletState({
    activity: [
      {
        txid,
        netValue: options.netValue ?? '0',
        confirmations: 0,
        blockHeight: null,
        blockTime: null,
        bump,
      },
    ],
  })

  return show(h(BumpScreen, { kind: options.kind ?? bump.speedUp, txid }))
}

function rateInput(): HTMLInputElement {
  const label = [...screen().querySelectorAll('label')].find(
    (candidate) => candidate.textContent?.trim() === 'New fee rate',
  )
  const id = label?.getAttribute('for')
  const field = id ? screen().querySelector<HTMLInputElement>(`#${id}`) : null

  if (!field) throw new Error('No fee rate input')

  return field
}

function reviewButton(): HTMLButtonElement {
  const button = buttonNamed('Review') as HTMLButtonElement | undefined

  if (!button) throw new Error('No Review button')

  return button
}

describe('Bump screen', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    forgetFeeEstimates()
    serve((request) => {
      if (request.operation === 'fees.estimate') return { ok: true, result: feeOptions }
      if (request.operation === 'wallet.sync') return 'hold'

      return { ok: false, error: 'Not reviewed in this test.' }
    })
  })

  afterEach(async () => {
    await show(null)
    appState.value = null
    forgetFeeEstimates()
  })

  it('shows the transaction summary and stuck rate badge', async () => {
    await showBump(
      { feeRate: 2, withParent: false, speedUp: 'speed-up', cancellable: true },
      { netValue: '-1500000' },
    )
    await settle()

    expect(screen().querySelector('[data-testid="bump-stuck-rate"]')?.textContent).toBe('2 sat/vB')
    expect(screen().textContent).toContain('Sent')
    expect(screen().textContent).toContain('\u22120.015 BTC')
    expect(screen().textContent).not.toContain('With parent')
  })

  it('marks a child bump whose rate includes its waiting parent', async () => {
    await showBump({ feeRate: 4.5, withParent: true, speedUp: 'speed-up', cancellable: false })
    await settle()

    expect(screen().querySelector('[data-testid="bump-stuck-rate"]')?.textContent).toBe(
      '4.5 sat/vB',
    )
    expect(screen().textContent).toContain('With parent')
  })

  it('pre-fills a valid bump above the stuck rate when mempool estimates are lower', async () => {
    const lowEstimates: FeeOptions = { slow: 3.1, normal: 3.1, fast: 3.1, estimated: true }

    fakeBrowser.reset()
    serve((request) => {
      if (request.operation === 'fees.estimate') return { ok: true, result: lowEstimates }
      if (request.operation === 'wallet.sync') return 'hold'

      return { ok: false, error: 'Not reviewed in this test.' }
    })

    await showBump(
      { feeRate: 3.29, withParent: false, speedUp: 'child', cancellable: false },
      { netValue: '420000' },
    )
    await settle()

    expect(rateInput().value).toBe('4.3')
    expect(screen().querySelector('[data-testid="bump-rate-delta"]')?.textContent).toBe(
      '+1.01 sat/vB',
    )
    expect(reviewButton().disabled).toBe(false)
    expect(screen().textContent).toContain('+1')
    expect(screen().textContent).toContain('+10')
    expect(screen().textContent).not.toContain('3.1')
  })

  it('disables Review and warns inline when the rate does not beat the stuck transaction', async () => {
    await showBump(
      { feeRate: 3.29, withParent: false, speedUp: 'child', cancellable: false },
      { netValue: '420000' },
    )
    await settle()

    await typeInto(rateInput(), '3.1')

    expect(reviewButton().disabled).toBe(true)
    expect(screen().textContent).toContain('Too low')
    expect(screen().textContent).toContain('Must be above 3.29 sat/vB.')

    await typeInto(rateInput(), '3.29')

    expect(reviewButton().disabled).toBe(true)

    await typeInto(rateInput(), '3.3')

    expect(reviewButton().disabled).toBe(false)
    expect(screen().textContent).not.toContain('Too low')
  })

  it('starts on Normal and offers mempool tiers when estimates clear the bump floor', async () => {
    const busyEstimates: FeeOptions = { slow: 6, normal: 10, fast: 18, estimated: true }

    fakeBrowser.reset()
    serve((request) => {
      if (request.operation === 'fees.estimate') return { ok: true, result: busyEstimates }
      if (request.operation === 'wallet.sync') return 'hold'

      return { ok: false, error: 'Not reviewed in this test.' }
    })

    await showBump({ feeRate: 2, withParent: false, speedUp: 'speed-up', cancellable: true })
    await settle()

    expect(rateInput().value).toBe('10')
    expect(screen().querySelector('[data-testid="bump-rate-delta"]')?.textContent).toBe('+8 sat/vB')
    expect(screen().textContent).toContain('Slow')
    expect(screen().textContent).toContain('Normal')
    expect(screen().textContent).toContain('Fast')
    expect(screen().textContent).toContain('Urgent')
  })

  it('steps the fee rate with the minus and plus buttons and clamps at the floor', async () => {
    await showBump({ feeRate: 3.29, withParent: false, speedUp: 'child', cancellable: false })
    await settle()

    expect(rateInput().value).toBe('4.3')

    await click(buttonLabelled('Increase fee rate'))
    expect(rateInput().value).toBe('5.3')

    await click(buttonLabelled('Decrease fee rate'))
    expect(rateInput().value).toBe('4.3')

    await click(buttonLabelled('Decrease fee rate'))
    expect(rateInput().value).toBe('3.3')
    expect(buttonLabelled('Decrease fee rate')?.disabled).toBe(true)
  })

  it('submits the chosen rate when Review is pressed', async () => {
    fakeBrowser.reset()

    const { requests } = serve((request) => {
      if (request.operation === 'fees.estimate') return { ok: true, result: feeOptions }
      if (request.operation === 'wallet.sync') return 'hold'

      return { ok: false, error: 'Not reviewed in this test.' }
    })

    await showBump({ feeRate: 3.29, withParent: false, speedUp: 'child', cancellable: false })
    await settle()

    await typeInto(rateInput(), '6.5')

    const form = screen().querySelector('form')

    await act(() => {
      form?.dispatchEvent(submitEvent())
    })
    await settle()

    expect(
      requests.find((request) => request.operation === 'send.prepareChild')?.payload,
    ).toMatchObject({ txid, feeRate: 6.5 })
  })

  it('shows a short warning notice only when cancelling a send', async () => {
    await showBump(
      { feeRate: 2, withParent: false, speedUp: 'speed-up', cancellable: true },
      { kind: 'cancel', netValue: '-1500000' },
    )
    await settle()

    expect(screen().textContent).toContain(
      'Returns coins to this wallet. The original send may still confirm first.',
    )
  })

  it('still allows bumping when fee estimation fails', async () => {
    fakeBrowser.reset()
    serve((request) => {
      if (request.operation === 'fees.estimate') return { ok: false, error: 'Esplora is down' }
      if (request.operation === 'wallet.sync') return 'hold'

      return { ok: false, error: 'Not reviewed in this test.' }
    })

    await showBump({ feeRate: 3.29, withParent: false, speedUp: 'child', cancellable: false })
    await settle()

    expect(screen().textContent).toContain("Couldn't estimate fees (Esplora is down).")
    expect(rateInput().value).toBe('4.3')
    expect(reviewButton().disabled).toBe(false)
  })

  it('selects a preset chip and clears errors quietly when the input is emptied', async () => {
    const lowEstimates: FeeOptions = { slow: 3.1, normal: 3.1, fast: 3.1, estimated: true }

    fakeBrowser.reset()
    serve((request) => {
      if (request.operation === 'fees.estimate') return { ok: true, result: lowEstimates }
      if (request.operation === 'wallet.sync') return 'hold'

      return { ok: false, error: 'Not reviewed in this test.' }
    })

    await showBump({ feeRate: 3.29, withParent: false, speedUp: 'child', cancellable: false })
    await settle()

    const plusFive = [...screen().querySelectorAll('button')].find((button) =>
      button.textContent?.startsWith('+5'),
    )

    await click(plusFive)

    expect(rateInput().value).toBe('8.3')
    expect(plusFive?.getAttribute('aria-pressed')).toBe('true')
    expect(screen().querySelector('[data-testid="bump-rate-delta"]')?.textContent).toBe(
      '+5.01 sat/vB',
    )

    await typeInto(rateInput(), '')

    expect(reviewButton().disabled).toBe(true)
    expect(screen().textContent).not.toContain('Too low')
    expect(screen().textContent).not.toContain('Must be above')

    await typeInto(rateInput(), 'abc')

    expect(reviewButton().disabled).toBe(true)
    expect(screen().textContent).toContain('Enter a rate from 0.001 to 5,000 sat/vB')
    expect(screen().textContent).not.toContain('Too low')
  })
})

describe('Bump rate helpers', () => {
  it('checks rates at core 0.001 sat/vB resolution', () => {
    expect(beatsStuckRate(3.29, 3.29)).toBe(false)
    expect(beatsStuckRate(3.2904, 3.29)).toBe(false)
    expect(beatsStuckRate(3.291, 3.29)).toBe(true)
    expect(beatsStuckRate(3.29, 3.290909)).toBe(false)
    expect(beatsStuckRate(3.291, 3.290909)).toBe(true)
  })

  it('computes the lowest step strictly above tricky floats', () => {
    expect(minimumStepRate(0.29)).toBe(0.3)
    expect(minimumStepRate(3.29)).toBe(3.3)
    expect(minimumStepRate(3.290909)).toBe(3.3)
    expect(minimumStepRate(2)).toBe(2.01)
    expect(minimumStepRate(null)).toBe(0.001)
  })

  it('picks mempool tiers or relative steps cleanly', () => {
    expect(
      bumpPresets(3.29, { slow: 3.1, normal: 3.1, fast: 3.1, estimated: true }).map(
        ({ label, rate }) => `${label}:${rate}`,
      ),
    ).toEqual(['+1:4.3', '+2:5.3', '+5:8.3', '+10:13.3'])

    expect(
      bumpPresets(2, { slow: 6, normal: 10, fast: 18, estimated: true }).map(
        ({ label, rate }) => `${label}:${rate}`,
      ),
    ).toEqual(['Slow:6', 'Normal:10', 'Fast:18', 'Urgent:27'])

    expect(
      bumpPresets(5, { slow: 2, normal: 4, fast: 15, estimated: true }).map(
        ({ label, rate }) => `${label}:${rate}`,
      ),
    ).toEqual(['+1:6', '+2:7', '+5:10', 'Fast:15'])

    expect(
      bumpPresets(2, { slow: 10, normal: 5, fast: 10, estimated: true }).map(
        ({ label, rate }) => `${label}:${rate}`,
      ),
    ).toEqual(['Normal:5', 'Fast:10', 'Urgent:15'])
  })

  it('picks suggested starting rates and clamps steppers within bounds', () => {
    expect(suggestedBumpRate(3.29, { slow: 3.1, normal: 3.1, fast: 3.1, estimated: true })).toBe(
      4.3,
    )
    expect(suggestedBumpRate(2, { slow: 6, normal: 10, fast: 18, estimated: true })).toBe(10)
    expect(stepBumpRate('3.8', -1, 3.29, 4.3)).toBe('3.3')
    expect(stepBumpRate('4999.5', 1, 3.29, 4.3)).toBe('5000')
  })
})
