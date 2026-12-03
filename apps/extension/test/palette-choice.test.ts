import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { pageKeys } from '../src/shared/storage-keys'
import { PopupApp } from '../src/ui/pages/popup/popup-app'
import { appState } from '../src/ui/stores/app'
import { navigate, resetTo } from '../src/ui/stores/navigation'
import { setPalette, watchTheme } from '../src/ui/stores/theme'
import { buttonNamed, click, serve, settle, show, walletState } from './popup-render'

function shownPalette(): string | undefined {
  return document.documentElement.dataset.palette
}

describe("Settings' palette", () => {
  beforeAll(() => {
    localStorage.clear()
    watchTheme()
  })

  beforeEach(() => {
    fakeBrowser.reset()
    resetTo({ name: 'home' })
    appState.value = walletState()
    serve((request) =>
      request.operation === 'app.state' ? { ok: true, result: walletState() } : 'hold',
    )
  })

  afterEach(async () => {
    await show(null)
    await act(() => setPalette('mulberry'))
    localStorage.clear()
  })

  it('draws Mulberry until Graphite is picked, and keeps the pick for the next page', async () => {
    expect(shownPalette()).toBe('mulberry')

    await show(h(PopupApp, { remembers: false }))
    await settle()
    await act(() => navigate({ name: 'settings' }))
    await vi.waitFor(() => expect(buttonNamed('Graphite')).toBeDefined())
    await click(buttonNamed('Graphite'))

    expect(shownPalette()).toBe('graphite')
    expect(localStorage.getItem(pageKeys.palette)).toBe('graphite')
    expect(buttonNamed('Graphite')?.getAttribute('aria-pressed')).toBe('true')
  })

  it('follows a pick made on another open page', async () => {
    localStorage.setItem(pageKeys.palette, 'graphite')
    await act(() => {
      window.dispatchEvent(Object.assign(new window.Event('storage'), { key: pageKeys.palette }))
    })

    expect(shownPalette()).toBe('graphite')
  })
})
