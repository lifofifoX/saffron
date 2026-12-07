import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PortalSession } from '../src/account/session'
import { addressSession, saffronSession } from './session-fixture'

const storageKey = 'saffron-portal-session'

// A tab that loaded with this session in the browser, and follows what the other tabs do.
async function openTab(session: PortalSession) {
  const page = new EventTarget()

  localStorage.setItem(storageKey, JSON.stringify(session))
  vi.stubGlobal('window', page)
  vi.resetModules()

  const { currentSession, followOtherTabs, onSessionEnd } = await import('../src/account/session')
  const ended = vi.fn()

  onSessionEnd(ended)
  followOtherTabs()

  return { page, currentSession, ended }
}

// What another tab's write to the browser's storage sends this one.
function stored(key: string, oldValue: string | null, newValue: string | null): Event {
  return Object.assign(new Event('storage'), { key, oldValue, newValue })
}

function shown(persisted: boolean): Event {
  return Object.assign(new Event('pageshow'), { persisted })
}

describe("a tab's session as other tabs change the browser's", () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.unstubAllGlobals())

  it('ends once another tab signs it out', async () => {
    const { page, currentSession, ended } = await openTab(addressSession)

    page.dispatchEvent(stored(storageKey, JSON.stringify(addressSession), null))

    expect(currentSession.value).toBeNull()
    expect(ended).toHaveBeenCalledOnce()
  })

  it('stays when another tab signs in, as this account or another', async () => {
    const { page, currentSession, ended } = await openTab(addressSession)
    const again = { ...addressSession, session: 'U'.repeat(43) }

    page.dispatchEvent(stored(storageKey, JSON.stringify(addressSession), JSON.stringify(again)))
    page.dispatchEvent(stored(storageKey, JSON.stringify(again), JSON.stringify(saffronSession)))

    expect(currentSession.value).toEqual(addressSession)
    expect(ended).not.toHaveBeenCalled()
  })

  it("stays when another tab removes something else, or another's session", async () => {
    const { page, currentSession, ended } = await openTab(addressSession)

    page.dispatchEvent(stored('another-key', JSON.stringify(addressSession), null))
    page.dispatchEvent(stored(storageKey, JSON.stringify(saffronSession), null))

    expect(currentSession.value).toEqual(addressSession)
    expect(ended).not.toHaveBeenCalled()
  })

  // The browser may keep a page its tab left for another site and show it again on Back, as it
  // was: it heard nothing of a sign-out meanwhile.
  it('ends when Back shows the page again and the browser no longer holds it', async () => {
    const { page, currentSession, ended } = await openTab(addressSession)

    localStorage.removeItem(storageKey)
    page.dispatchEvent(shown(false))

    expect(currentSession.value).toEqual(addressSession)

    page.dispatchEvent(shown(true))

    expect(currentSession.value).toBeNull()
    expect(ended).toHaveBeenCalledOnce()
  })

  it("ends when Back shows the page again and the browser holds another's, which it keeps", async () => {
    const { page, currentSession } = await openTab(addressSession)

    localStorage.setItem(storageKey, JSON.stringify(saffronSession))
    page.dispatchEvent(shown(true))

    expect(currentSession.value).toBeNull()
    expect(localStorage.getItem(storageKey)).toBe(JSON.stringify(saffronSession))
  })

  it('stays when Back shows the page again and the browser still holds it', async () => {
    const { page, currentSession, ended } = await openTab(addressSession)

    page.dispatchEvent(shown(true))

    expect(currentSession.value).toEqual(addressSession)
    expect(ended).not.toHaveBeenCalled()
  })
})
