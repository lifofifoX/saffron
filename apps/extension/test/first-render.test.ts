import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { sessionKeys } from '../src/shared/storage-keys'
import { startPage } from '../src/ui/page-start'
import { PopupApp } from '../src/ui/pages/popup/popup-app'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { cancelAskedAppState } from '../src/ui/stores/early-state'
import { resetTo } from '../src/ui/stores/navigation'
import {
  idle,
  remoteWalletState,
  screen,
  serve,
  settle,
  show,
  showBeforeAFrame,
  walletSnapshot,
  walletState,
} from './popup-render'

const firstRender = 'saffron:first-render'

const receiveCode = vi.hoisted(() => {
  let arrive = () => {}
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve
  })

  return { arrive: () => arrive(), arrived }
})

vi.mock('../src/ui/pages/popup/receive-screen', async () => {
  await receiveCode.arrived

  return { ReceiveScreen: () => h('h1', {}, 'Receive') }
})

const settingsCode = vi.hoisted(() => ({ asked: false }))

vi.mock('../src/ui/pages/popup/settings-screen', () => {
  settingsCode.asked = true

  return { SettingsScreen: () => h('h1', {}, 'Settings') }
})

async function showPopup(): Promise<void> {
  serve((request) => {
    if (request.operation === 'app.state') return { ok: true, result: walletState() }
    if (request.operation === 'wallet.sync') return 'hold'

    return { ok: true, result: null }
  })

  await show(h(PopupApp, { remembers: false }))
  await settle()
}

function marked(): boolean {
  return performance.getEntriesByName(firstRender).length > 0
}

beforeEach(() => {
  fakeBrowser.reset()
  resetSyncTracking()
  performance.clearMarks(firstRender)
  appState.value = walletState()
})

afterEach(async () => {
  vi.useRealTimers()
  cancelAskedAppState()
  await show(null)
  resetTo({ name: 'home' })
})

describe("the popup's first render", () => {
  it('is marked once Home is drawn', async () => {
    resetTo({ name: 'home' })
    await showPopup()

    expect(screen().textContent).not.toBe('')
    expect(marked()).toBe(true)
  })

  it('draws Home before a frame passes, from the state asked for as the page opened', async () => {
    serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: remoteWalletState() }

      return 'hold'
    })
    await fakeBrowser.storage.session.set({
      [sessionKeys.snapshot('first', 'regtest')]: walletSnapshot(),
    })
    appState.value = null
    resetTo({ name: 'home' })
    startPage(false)
    await settle()

    vi.useFakeTimers()
    await showBeforeAFrame(h(PopupApp, { remembers: false }))

    expect(screen().querySelector('[data-testid="total-balance"]')).not.toBeNull()
  })

  it('is marked only once a screen whose code loads has drawn', async () => {
    resetTo({ name: 'receive' })
    await showPopup()

    expect(screen().textContent).toBe('')
    expect(marked()).toBe(false)

    receiveCode.arrive()
    await settle()

    expect(screen().textContent).toBe('Receive')
    expect(marked()).toBe(true)
  })
})

describe('the screens Home leads to', () => {
  it('load their code once the page that drew Home is idle', async () => {
    resetTo({ name: 'home' })
    await showPopup()

    expect(settingsCode.asked).toBe(false)

    await idle()
    await vi.waitFor(() => expect(settingsCode.asked).toBe(true))
  })
})
