import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { FeePicker } from '../src/ui/components/fee-picker'
import { HomeScreen } from '../src/ui/pages/popup/home/home-screen'
import { ImportWalletScreen } from '../src/ui/pages/popup/onboarding/import-wallet-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { clearDraft, startDraft } from '../src/ui/stores/wallet-draft'
import {
  buttonNamed,
  click,
  inputEvent,
  screen,
  serve,
  show,
  snapshotInscription,
  walletState,
} from './popup-render'

function tabs(): Element[] {
  return [...screen().querySelectorAll('[role="tab"]')]
}

function selectedTab(): Element | undefined {
  return tabs().find((tab) => tab.getAttribute('aria-selected') === 'true')
}

// linkedom calls a bubbling event's listeners on its target, so the key goes to the tab list itself.
async function press(key: string): Promise<void> {
  await act(() => {
    screen()
      .querySelector('[role="tablist"]')
      ?.dispatchEvent(Object.assign(new window.Event('keydown'), { key }))
  })
}

beforeEach(() => {
  fakeBrowser.reset()
  localStorage.clear()
  resetSyncTracking()
  appState.value = walletState({ inscriptions: [snapshotInscription()] })
  serve(() => 'hold')
})

afterEach(async () => {
  await show(null)
})

describe("Home's tabs", () => {
  it('label their panel, which names the selected tab', async () => {
    await show(h(HomeScreen, {}))

    const panel = screen().querySelector('[role="tabpanel"]')

    expect(panel?.getAttribute('aria-labelledby')).toBe(selectedTab()?.id)
    expect(tabs().map((tab) => tab.getAttribute('aria-controls'))).toEqual(
      tabs().map(() => panel?.id),
    )
    expect(tabs().map((tab) => tab.getAttribute('tabIndex'))).toEqual(['0', '-1', '-1'])
  })

  it('move with the arrow keys, Home and End, and focus the tab they select', async () => {
    const focused: string[] = []

    await show(h(HomeScreen, {}))

    for (const tab of tabs()) {
      tab.addEventListener('focus', () => focused.push(tab.textContent ?? ''))
    }

    await press('ArrowRight')

    expect(selectedTab()?.textContent).toBe('Coins')

    await press('End')

    expect(selectedTab()?.textContent).toBe('Inscriptions')

    await press('ArrowRight')

    expect(selectedTab()?.textContent).toBe('Activity')

    await press('ArrowLeft')
    await press('Home')

    expect(selectedTab()?.textContent).toBe('Activity')
    expect(focused).toEqual(['Coins', 'Inscriptions', 'Activity', 'Inscriptions', 'Activity'])
  })
})

describe('the custom fee rate', () => {
  it('reopens an invalid saved inline rate for correction and reports no rate until it is valid', async () => {
    const rates: (number | null)[] = []
    await show(
      h(FeePicker, {
        initial: { speed: 'custom', customRate: '0' },
        inlineCustom: true,
        onRateChange: (rate) => rates.push(rate),
      }),
    )
    const field = screen().querySelector<HTMLInputElement>('input[aria-label^="Custom fee rate"]')
    if (!field) throw new Error('No custom fee rate field')
    expect(field.value).toBe('0')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(rates.at(-1)).toBeNull()

    field.value = '0.001'
    await act(() => {
      field.dispatchEvent(inputEvent())
    })
    await act(() => {
      field.dispatchEvent(new window.Event('blur'))
    })
    expect(rates.at(-1)).toBe(0.001)
    expect(buttonNamed('Custom0.001 sat/vB')?.getAttribute('aria-pressed')).toBe('true')
  })

  it('names its error as the field description', async () => {
    await show(h(FeePicker, { onRateChange: () => undefined }))

    const custom = [...screen().querySelectorAll('button')].find((button) =>
      button.textContent?.startsWith('Custom'),
    )

    await click(custom)

    const rate = screen().querySelector<HTMLInputElement>('input[aria-label^="Custom fee rate"]')

    if (!rate) throw new Error('No custom fee rate field')

    expect(rate.hasAttribute('aria-describedby')).toBe(false)

    rate.value = '0'
    await act(() => {
      rate.dispatchEvent(inputEvent())
    })

    const description = screen().querySelector(`[id="${rate.getAttribute('aria-describedby')}"]`)

    expect(description?.textContent).toContain('sat/vB')
  })
})

describe('the BIP39 passphrase', () => {
  afterEach(clearDraft)

  it('is masked but kept from password managers', async () => {
    startDraft('import-mnemonic', { mnemonic: '', passphrase: '' })
    await show(h(ImportWalletScreen, { source: 'import-mnemonic' }))
    await click(buttonNamed('Add a BIP39 passphrase'))

    const passphrase = screen().querySelector('input[type="password"]')

    expect(passphrase?.getAttribute('autocomplete')).toBe('off')
  })
})
