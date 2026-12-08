import { saffronProviderId } from '@saffron/provider'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installProvider } from '../src/provider/page-provider'

function setupHtmlPage() {
  const addEventListener = vi.fn()
  const pageWindow: Record<string, unknown> = {
    addEventListener,
    postMessage: vi.fn(),
    location: { origin: 'https://site.example' },
  }
  vi.stubGlobal('window', pageWindow)
  vi.stubGlobal('document', { contentType: 'text/html' })
  return { pageWindow, addEventListener }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('installProvider', () => {
  it('defines a frozen, non-writable, non-configurable window.saffron and registers WBIP once', () => {
    const { pageWindow, addEventListener } = setupHtmlPage()

    installProvider()

    const descriptor = Object.getOwnPropertyDescriptor(pageWindow, saffronProviderId)
    expect(descriptor).toMatchObject({
      enumerable: true,
      writable: false,
      configurable: false,
    })
    expect(Object.isFrozen(descriptor?.value)).toBe(true)
    expect(pageWindow.wbip_providers).toEqual([expect.objectContaining({ id: 'saffron' })])
    expect(pageWindow.btc_providers).toEqual([expect.objectContaining({ id: 'saffron' })])
    expect(addEventListener).toHaveBeenCalledTimes(1)

    expect(() => installProvider()).not.toThrow()
    expect(addEventListener).toHaveBeenCalledTimes(1)
  })

  it('returns silently without registering WBIP when window.saffron is locked by another script', () => {
    const { pageWindow, addEventListener } = setupHtmlPage()
    const decoy = Object.freeze({ fake: true })
    Object.defineProperty(pageWindow, saffronProviderId, {
      value: decoy,
      writable: false,
      configurable: false,
    })

    expect(() => installProvider()).not.toThrow()
    expect(pageWindow[saffronProviderId]).toBe(decoy)
    expect(pageWindow.wbip_providers).toBeUndefined()
    expect(pageWindow.btc_providers).toBeUndefined()
    expect(addEventListener).not.toHaveBeenCalled()
  })
})
