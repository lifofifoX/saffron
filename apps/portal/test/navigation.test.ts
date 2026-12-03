import { afterEach, describe, expect, it, vi } from 'vitest'
import { newWalletSecret, walletIdOf } from '../src/events/wallet-keys'
import { holdsPaymentFor, pendingDraftHandoffFor } from '../src/spend/handoff-draft'
import { currentRoute, navigate, startRouting } from '../src/ui/navigation'
import { walletPath } from '../src/ui/routes'

// A tab's window, address and history, as far as routing reads and moves them.
function openTab(address: string) {
  const page = new EventTarget()
  const tab = { url: new URL(address), state: null as unknown }

  function move(state: unknown, _title: string, path: string) {
    tab.state = state
    tab.url = new URL(path, tab.url.origin)
  }

  vi.stubGlobal('window', Object.assign(page, { scrollTo: () => undefined }))
  vi.stubGlobal('location', {
    get href() {
      return tab.url.href
    },
    get origin() {
      return tab.url.origin
    },
    get pathname() {
      return tab.url.pathname
    },
    get search() {
      return tab.url.search
    },
  })
  vi.stubGlobal('history', {
    get state() {
      return tab.state
    },
    replaceState: move,
    pushState: move,
  })

  return { page, tab }
}

function shown(persisted: boolean): Event {
  return Object.assign(new Event('pageshow'), { persisted })
}

describe('navigation', () => {
  afterEach(() => vi.unstubAllGlobals())

  // The browser may keep a page the tab left for another site and show it again on Back, as it
  // was, with the handoff of a payment the member walked away from still in its memory.
  it('drops a payment as the tab leaves for another site, and opens the overview when Back shows the page again', () => {
    const secret = newWalletSecret()
    const walletId = walletIdOf(secret)
    const { page, tab } = openTab(`http://portal.test/?draft=handoff#${secret}`)
    const form = { kind: 'wallet', walletId, section: { kind: 'new-proposal' } }

    startRouting()
    page.dispatchEvent(shown(false))

    expect(currentRoute.value).toEqual(form)
    expect(pendingDraftHandoffFor(walletId)).toBe('handoff')

    page.dispatchEvent(new Event('pagehide'))

    expect(holdsPaymentFor(walletId)).toBe(false)

    page.dispatchEvent(shown(true))

    expect(currentRoute.value).toEqual({ kind: 'wallet', walletId, section: { kind: 'overview' } })
    expect(tab.url.pathname).toBe(walletPath(walletId))
  })

  it("leaves a page where it was scrolled to while a proposal's sheet opens over it and closes", () => {
    const walletId = walletIdOf(newWalletSecret())
    const { page } = openTab(`http://portal.test${walletPath(walletId, { kind: 'proposals' })}`)
    const scrolled = vi.fn()
    const proposal = { txid: 'ab'.repeat(32), pathIndex: 0 }

    Object.assign(page, { scrollTo: scrolled })
    startRouting()
    navigate(walletPath(walletId, { kind: 'proposal', proposal }))

    expect(currentRoute.value).toEqual({
      kind: 'wallet',
      walletId,
      section: { kind: 'proposal', proposal },
    })

    navigate(walletPath(walletId, { kind: 'proposals' }), true)

    expect(scrolled).not.toHaveBeenCalled()

    navigate(walletPath(walletId, { kind: 'receive' }))

    expect(scrolled).toHaveBeenCalledTimes(1)
  })
})
