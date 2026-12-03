import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { PopupApp } from '../src/ui/pages/popup/popup-app'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { resetTo } from '../src/ui/stores/navigation'
import { screen, serve, settle, show, walletState } from './popup-render'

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
