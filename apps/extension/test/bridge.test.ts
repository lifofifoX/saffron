import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { startBridge } from '../src/provider/bridge'
import './popup-render'

function setPrerendering(prerendering: boolean): void {
  Object.defineProperty(document, 'prerendering', { value: prerendering, configurable: true })
}

beforeEach(() => {
  fakeBrowser.reset()
})

afterEach(() => {
  Reflect.deleteProperty(document, 'prerendering')
})

describe('the bridge', () => {
  it("holds a prerendered page's calls until the user opens the page", async () => {
    const port = {
      onMessage: { addListener: vi.fn() },
      onDisconnect: { addListener: vi.fn() },
      postMessage: vi.fn(),
      disconnect: vi.fn(),
    }
    const connect = vi.spyOn(fakeBrowser.runtime, 'connect').mockReturnValue(port as never)

    setPrerendering(true)
    startBridge()
    const request = new window.Event('message')

    Object.assign(request, {
      source: window,
      data: { target: 'saffron-bridge', id: 'first', method: 'getAccounts', params: null },
    })
    window.dispatchEvent(request)
    await Promise.resolve()

    expect(connect).not.toHaveBeenCalled()

    setPrerendering(false)
    document.dispatchEvent(new window.Event('prerenderingchange'))
    await vi.waitFor(() =>
      expect(port.postMessage).toHaveBeenCalledWith({
        method: 'getAccounts',
        params: null,
      }),
    )
  })
})
