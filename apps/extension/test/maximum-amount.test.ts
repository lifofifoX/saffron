import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { OperationRequest, OperationResponse } from '../src/messaging/operations'
import { SendScreen } from '../src/ui/pages/popup/send/send-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { forgetFeeEstimates } from '../src/ui/stores/fee-estimates'
import { clearSendDrafts } from '../src/ui/stores/send-draft'
import {
  buttonNamed,
  click,
  feeOptions,
  type HeldRequest,
  inputEvent,
  nameRecipient,
  regtestRecipient,
  screen,
  serve,
  settle,
  show,
  snapshotUtxo,
  submitEvent,
  walletState,
} from './popup-render'

const coin = snapshotUtxo({ outpoint: `${'a'.repeat(64)}:0`, value: '50000' })

type Maximum = (request: OperationRequest<'send.maximumBitcoin'>) => OperationResponse | 'hold'
type Fees = OperationResponse | 'hold'

const estimated: Fees = { ok: true, result: feeOptions }

// A hundred SATS of fee for each sat/vB, so each rate has its own amount.
const lessTheFee: Maximum = ({ payload }) => ({
  ok: true,
  result: { amount: String(50_000 - payload.feeRate * 100) },
})

let requests: OperationRequest[]
let held: HeldRequest[]

afterEach(async () => {
  clearSendDrafts()
  await show(null)
})

// Open Send and fill in the recipient.
async function open(maximum: Maximum, fees: Fees = estimated): Promise<void> {
  fakeBrowser.reset()
  resetSyncTracking()
  appState.value = walletState({ utxos: [coin] })
  ;({ requests, held } = serve((request) => {
    if (request.operation === 'fees.estimate') return fees
    if (request.operation === 'wallet.sync') return 'hold'
    if (request.operation === 'send.maximumBitcoin') {
      return maximum(request as OperationRequest<'send.maximumBitcoin'>)
    }

    return { ok: false, error: 'Not reviewed in this test.' }
  }))
  await show(h(SendScreen, {}))
  await settle()
  await nameRecipient()
  await settle()
}

function field(label: string): HTMLInputElement {
  const found = [...screen().querySelectorAll('label')]
    .find((candidate) => candidate.textContent?.startsWith(label))
    ?.parentElement?.querySelector('input')

  if (!found) throw new Error(`No ${label} field`)

  return found
}

async function fill(label: string, value: string): Promise<void> {
  const input = field(label)

  input.value = value
  await act(() => {
    input.dispatchEvent(inputEvent())
  })
  await settle()
}

async function press(name: string): Promise<void> {
  await click(
    [...screen().querySelectorAll('button')].find((button) => button.textContent?.startsWith(name)),
  )
  await settle()
}

function asked(): unknown[] {
  return requests
    .filter((request) => request.operation === 'send.maximumBitcoin')
    .map((request) => request.payload)
}

describe('Max in Send bitcoin', () => {
  beforeEach(() => open(lessTheFee))

  it('says Maximum until there is a fee rate to work the amount out at', async () => {
    await show(null)
    clearSendDrafts()
    forgetFeeEstimates()
    await open(lessTheFee, 'hold')
    await press('Max')

    expect(field('Amount').value).toBe('')
    expect(field('Amount').placeholder).toBe('Maximum')
    expect(field('Amount').disabled).toBe(false)
    expect(buttonNamed('Max')?.getAttribute('aria-pressed')).toBe('true')
    expect(asked()).toEqual([])
  })

  it('shows the amount the service worker works out at the chosen rate', async () => {
    await press('Max')

    expect(asked()).toEqual([
      { recipient: regtestRecipient, feeRate: 2, pathIndex: null, coins: null },
    ])
    expect(field('Amount').value).toBe('0.000498')
    expect(field('Amount').disabled).toBe(false)
  })

  it('clears the maximum when the recipient is edited to an invalid address', async () => {
    await press('Max')
    await fill('Recipient', regtestRecipient.slice(0, -1))

    expect(field('Amount').value).toBe('')
    expect(field('Amount').placeholder).toBe('Maximum')
    expect(buttonNamed('Review')?.hasAttribute('disabled')).toBe(true)
    expect(asked()).toHaveLength(1)

    await fill('Recipient', regtestRecipient)

    expect(asked()).toHaveLength(2)
    expect(field('Amount').value).toBe('0.000498')
  })

  it('works the amount out again when the rate changes', async () => {
    await press('Max')
    await press('Fast')

    expect(asked().at(-1)).toMatchObject({ feeRate: 3 })
    expect(field('Amount').value).toBe('0.000497')
  })

  it('works it out for the picked coins when the user applies them', async () => {
    await press('Max')
    await press('Coins')

    const box = screen().querySelector<HTMLInputElement>(
      `[aria-label="Pick coin ${coin.outpoint}"]`,
    )

    if (!box) throw new Error('No coin to pick')

    box.checked = true
    await act(() => {
      box.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    await settle()
    expect(asked().at(-1)).toMatchObject({ coins: null })
    await press('Use 1 coin')

    expect(asked().at(-1)).toMatchObject({
      coins: { outpoints: [coin.outpoint], confirmed: [], confirmedPending: [] },
    })
    expect(field('Amount').value).toBe('0.000498')
  })

  it('gives the field back with what was typed when Max is pressed again', async () => {
    await fill('Amount', '0.0001')
    await press('Max')
    await press('Max')

    expect(field('Amount').value).toBe('0.0001')
    expect(field('Amount').disabled).toBe(false)
    expect(buttonNamed('Max')?.getAttribute('aria-pressed')).toBe('false')
  })

  it('still asks Review for the maximum, not for the amount shown', async () => {
    await press('Max')
    await act(() => {
      screen().querySelector('form')?.dispatchEvent(submitEvent())
    })
    await settle()

    const review = requests.find((request) => request.operation === 'send.prepareBitcoin')

    expect(review?.payload).toMatchObject({ amount: 'max', feeRate: 2 })
  })

  it('reviews the edited amount after changing a digit of the maximum', async () => {
    await press('Max')
    await fill('Amount', field('Amount').value.slice(0, -1))
    expect(buttonNamed('Max')?.getAttribute('aria-pressed')).toBe('false')
    await press('Fast')
    expect(field('Amount').value).toBe('0.00049')
    await act(() => {
      screen().querySelector('form')?.dispatchEvent(submitEvent())
    })
    await settle()

    const review = requests.find((request) => request.operation === 'send.prepareBitcoin')

    expect(review?.payload).toMatchObject({ amount: '49000', feeRate: 3 })
  })
})

describe('Max when the amount cannot be worked out', () => {
  it('says why under the field', async () => {
    await open(() => ({ ok: false, error: 'Insufficient funds: 600 SATS required' }))
    await press('Max')

    expect(field('Amount').placeholder).toBe('Maximum')
    expect(field('Amount').value).toBe('')
    expect(field('Amount').getAttribute('aria-invalid')).toBe('true')
    expect(screen().textContent).toContain('Insufficient funds: 600 SATS required')
  })

  it('drops what it said once Max is off', async () => {
    await open(() => ({ ok: false, error: 'Insufficient funds: 600 SATS required' }))
    await press('Max')
    await press('Max')

    expect(field('Amount').getAttribute('aria-invalid')).toBe('false')
    expect(screen().textContent).not.toContain('Insufficient funds')
  })

  it('works the amount out again after a sync', async () => {
    await open(lessTheFee)
    await press('Max')

    expect(asked()).toHaveLength(1)

    await act(() => {
      appState.value = walletState({ utxos: [coin], syncedAt: Date.now() + 60_000 })
    })
    await settle()

    expect(asked()).toHaveLength(2)
  })

  it('keeps the answer for the rate chosen last, whichever answer comes last', async () => {
    await open(() => 'hold')
    await press('Max')
    await press('Fast')

    const [normal, fast] = held.filter(({ request }) => request.operation === 'send.maximumBitcoin')

    await act(() => {
      fast?.respond({ ok: true, result: { amount: '49700' } })
      normal?.respond({ ok: true, result: { amount: '49800' } })
    })
    await settle()

    expect(field('Amount').value).toBe('0.000497')
  })

  it('keeps an amount typed while the maximum is being worked out', async () => {
    await open(() => 'hold')
    await press('Max')
    const pending = held.find(({ request }) => request.operation === 'send.maximumBitcoin')

    if (!pending) throw new Error('No maximum request in flight')

    await fill('Amount', '0.0002')
    await act(() => {
      pending.respond({ ok: true, result: { amount: '49800' } })
    })
    await settle()

    expect(field('Amount').value).toBe('0.0002')
    expect(buttonNamed('Max')?.getAttribute('aria-pressed')).toBe('false')
  })

  it('shows large maxima as editable digits without thousands separators', async () => {
    await open(() => ({ ok: true, result: { amount: '123456789012' } }))
    await press('Max')
    expect(field('Amount').value).toBe('1234.56789012')
    await fill('Amount', field('Amount').value.slice(0, -1))

    expect(field('Amount').getAttribute('aria-invalid')).toBe('false')
    expect(buttonNamed('Review')?.hasAttribute('disabled')).toBe(false)
  })
})
