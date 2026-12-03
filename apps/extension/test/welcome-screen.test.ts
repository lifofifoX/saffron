import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { ConfirmMnemonicScreen } from '../src/ui/pages/popup/onboarding/confirm-mnemonic-screen'
import { WelcomeScreen } from '../src/ui/pages/popup/onboarding/welcome-screen'
import { appState } from '../src/ui/stores/app'
import { resetTo, screenStack } from '../src/ui/stores/navigation'
import { resetToStart, startOnNewWallet } from '../src/ui/stores/start-screen'
import { surface } from '../src/ui/stores/surface'
import { tabTask, takeTabTask } from '../src/ui/stores/tab-page'
import { clearDraft, startDraft, walletDraft } from '../src/ui/stores/wallet-draft'
import {
  buttonNamed,
  click,
  inputEvent,
  screen,
  serve,
  settle,
  show,
  walletState,
} from './popup-render'

const phrase =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe('Connect a Ledger', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    appState.value = walletState()
    resetTo({ name: 'welcome' })
  })

  afterEach(() => {
    surface.value = 'popup'
    clearDraft()
    vi.restoreAllMocks()
  })

  it('opens the Ledger tab from the popup', async () => {
    const opened = vi.spyOn(fakeBrowser.tabs, 'create')

    await show(h(WelcomeScreen, {}))
    await click(buttonNamed('Connect a Ledger'))

    expect(opened).toHaveBeenCalledOnce()
    expect(screenStack.value).toEqual([{ name: 'welcome' }])
  })

  it('stays in the Ledger tab, which can already ask for the device', async () => {
    const opened = vi.spyOn(fakeBrowser.tabs, 'create')

    surface.value = 'tab'
    await show(h(WelcomeScreen, {}))
    await click(buttonNamed('Connect a Ledger'))

    expect(opened).not.toHaveBeenCalled()
    expect(screenStack.value.at(-1)).toEqual({ name: 'connect-ledger' })
    expect(walletDraft.value?.source).toBe('ledger')
  })
})

// A new recovery phrase is kept in memory only, and Chrome closes the toolbar popup as soon as the
// user switches apps to save it: reopened, the popup would make another phrase.
describe('Create a new wallet', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    appState.value = walletState()
    resetTo({ name: 'welcome' })
    serve(() => ({ ok: true, result: { mnemonic: phrase } }))
  })

  afterEach(async () => {
    await show(null)
    surface.value = 'popup'
    tabTask.value = 'connect-ledger'
    clearDraft()
    vi.restoreAllMocks()
  })

  it('makes the wallet in a tab from the toolbar popup, and no phrase in the popup', async () => {
    const opened = vi.spyOn(fakeBrowser.tabs, 'create')

    vi.spyOn(fakeBrowser.tabs, 'getCurrent').mockResolvedValue(undefined)
    await show(h(WelcomeScreen, {}))
    await click(buttonNamed('Create a new wallet'))
    await settle()

    expect(opened.mock.calls.map(([tab]) => tab.url)).toEqual([
      expect.stringMatching(/\/ledger\.html#create$/),
    ])
    expect(walletDraft.value).toBeNull()
    expect(screenStack.value).toEqual([{ name: 'welcome' }])
  })

  // The tab's address says what it was opened for. Left there, a reload, or Chrome opening the tab
  // again, would swap a phrase already saved for a new one.
  it('takes the request from the tab’s address once', () => {
    const location = { hash: '#create' }
    const history = {
      replaceState: (_state: unknown, _title: string, hash: string) => {
        location.hash = hash
      },
    }

    vi.stubGlobal('window', { location, history })

    try {
      expect([takeTabTask(), takeTabTask()]).toEqual(['create-wallet', 'wallet'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('starts on the new phrase once in the tab opened for it, and at Home after a lock', async () => {
    const opened = vi.spyOn(fakeBrowser.tabs, 'create')

    surface.value = 'tab'
    tabTask.value = 'create-wallet'
    startOnNewWallet()
    await show(h(WelcomeScreen, {}))
    await settle()

    expect(opened).not.toHaveBeenCalled()
    expect(walletDraft.value).toMatchObject({ source: 'create', mnemonic: phrase })
    expect(screenStack.value.map((screen) => screen.name)).toEqual([
      'home',
      'welcome',
      'show-mnemonic',
    ])

    clearDraft()
    resetToStart()
    await show(null)
    await show(h(WelcomeScreen, {}))
    await settle()

    expect(walletDraft.value).toBeNull()
    expect(screenStack.value).toEqual([{ name: 'home' }])
  })
})

describe('the check of a new phrase', () => {
  afterEach(async () => {
    await show(null)
    clearDraft()
  })

  async function type(field: HTMLInputElement | undefined, value: string): Promise<void> {
    if (!field) throw new Error('No field to type in')

    await act(() => {
      field.value = value
      field.dispatchEvent(inputEvent())
    })
  }

  // A copy of another phrase left Continue off with no reason. But a word still being typed is no
  // wrong word yet: every word of this phrase starts with "ab".
  it('says the words are wrong only once one can no longer become its word', async () => {
    startDraft('create', { mnemonic: phrase })
    await show(h(ConfirmMnemonicScreen, {}))

    const fields = [...screen().querySelectorAll('input')] as HTMLInputElement[]

    for (const field of fields) await type(field, 'ab')

    expect(fields).toHaveLength(3)
    expect(screen().textContent).not.toContain("aren't this phrase's words")

    await type(fields[0], 'zebra')

    expect(screen().textContent).toContain("These aren't this phrase's words")
  })
})
