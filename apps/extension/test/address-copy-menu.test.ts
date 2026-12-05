import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { handlers } from '../src/background/handlers'
import { createRouter } from '../src/background/router'
import {
  givenOutAddressMessage,
  newReceiveAddress,
  paidAddressMessage,
} from '../src/background/services/receive'
import { esploraUnreachableMessage, syncActiveWallet } from '../src/background/services/sync'
import type { OperationRequest, OperationResponse } from '../src/messaging/operations'
import { hoverCloseMilliseconds } from '../src/ui/components/menu'
import { ScreenPlaceContext } from '../src/ui/hooks/screen-place'
import { AddressCopyMenu, closeMilliseconds } from '../src/ui/pages/popup/home/address-copy-menu'
import { HomeScreen } from '../src/ui/pages/popup/home/home-screen'
import { appState, refreshAppState, resetSyncTracking, syncWallet } from '../src/ui/stores/app'
import type { ScreenPlace } from '../src/ui/stores/navigation'
import { watchShownAddress } from '../src/ui/stores/receive-addresses'
import type { FakeChain } from './fake-chain'
import {
  buttonLabelled,
  click,
  focusedDuring,
  receiveAddresses,
  requestsFor,
  screen,
  serve,
  settle,
  show,
  toggleMenu,
  walletSnapshot,
  walletState,
} from './popup-render'
import { paymentAddress, startWallet } from './service-setup'

const extension = { extensionId: 'saffron', extensionOrigin: 'chrome-extension://saffron/' }
const popup = { id: 'saffron', url: 'chrome-extension://saffron/popup.html' }

let writes: string[]
let shows: number
let closes: number

function rows(): HTMLButtonElement[] {
  return [...screen().querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')]
}

function rowTexts(): (string | null)[] {
  return rows().map((row) => row.textContent)
}

function alertText(): string | undefined {
  return screen().querySelector('[role="menu"] [role="alert"]')?.textContent ?? undefined
}

function checkedRows(requests: OperationRequest[]): unknown[] {
  return requests
    .filter((request) => request.operation === 'wallet.issueReceiveAddress')
    .map(({ payload }) => payload)
}

function holdSyncs(answer: (request: OperationRequest) => OperationResponse) {
  return serve((request) => (request.operation === 'wallet.sync' ? 'hold' : answer(request)))
}

async function open(): Promise<void> {
  await toggleMenu('Copy address', 'open')
  await settle()
}

function menuElement(): Element {
  const menu = screen().querySelector('[role="menu"]')

  if (!menu) throw new Error('No menu')

  return menu
}

// linkedom has no popover API, so the menu gets stand-ins for showPopover and hidePopover that send
// the toggle a real popover does as it opens and closes.
async function showMenu(): Promise<void> {
  await show(h(AddressCopyMenu, {}))

  const menu = menuElement()

  Object.assign(menu, {
    showPopover() {
      shows += 1
      menu.dispatchEvent(Object.assign(new window.Event('toggle'), { newState: 'open' }))
    },
    hidePopover() {
      closes += 1
      menu.dispatchEvent(Object.assign(new window.Event('toggle'), { newState: 'closed' }))
    },
  })
}

// A pointer coming over an element or leaving it, which no element above it hears.
async function point(
  element: Element | undefined,
  name: 'pointerenter' | 'pointerleave',
  pointerType: 'mouse' | 'touch' = 'mouse',
): Promise<void> {
  if (!element) throw new Error('Nothing to point at')

  await act(() => {
    element.dispatchEvent(Object.assign(new window.Event(name), { pointerType }))
  })
}

// Lets what a click or the menu's opening started run to its end while the timers are faked.
async function settleFaked(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  writes = []
  shows = 0
  closes = 0
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async (text: string) => {
        writes.push(text)
      },
    },
  })
})

afterEach(async () => {
  await show(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("the header's copy menu", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState()
  })

  it('asks for the addresses only once it opens, and lists them with what each is for', async () => {
    const { requests } = holdSyncs(() => ({
      ok: true,
      result: receiveAddresses({ paymentAddresses: [] }),
    }))

    await showMenu()
    await settle()

    expect(requestsFor(requests, 'wallet.receiveAddresses')).toBe(0)
    expect(buttonLabelled('Copy address')?.getAttribute('aria-haspopup')).toBe('menu')
    expect(rows()).toEqual([])

    await open()

    expect(requestsFor(requests, 'wallet.receiveAddresses')).toBe(1)
    expect(
      requests.find((request) => request.operation === 'wallet.receiveAddresses')?.payload,
    ).toEqual({ listsPayments: false, issuePayment: false })
    expect(rowTexts()).toEqual(['Protectedbcrt1pordinals', 'Bitcoinbcrt1qpayment'])
    expect(rows().map((row) => row.getAttribute('aria-label'))).toEqual([
      'Copy protected address',
      'Copy Bitcoin address',
    ])
  })

  it('copies a row and ticks it, asking the wallet first for a Bitcoin one', async () => {
    const { requests } = holdSyncs(() => ({ ok: true, result: receiveAddresses() }))

    await showMenu()
    await open()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await click(buttonLabelled('Copy protected address'))
    await settleFaked()

    expect(checkedRows(requests)).toEqual([])
    expect(rows()[0]?.getAttribute('aria-label')).toBe('Copied')

    await click(buttonLabelled('Copy Bitcoin address'))
    await settleFaked()

    expect(writes).toEqual(['bcrt1pordinals', 'bcrt1qpayment'])
    expect(rows().map((row) => row.getAttribute('aria-label'))).toEqual(['Copied', 'Copied'])
    expect(checkedRows(requests)).toEqual([{ paymentIndex: 0, address: 'bcrt1qpayment' }])
  })

  it('closes half a second after a copy, once the row has replied', async () => {
    holdSyncs(() => ({ ok: true, result: receiveAddresses() }))

    await showMenu()
    await open()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await click(buttonLabelled('Copy protected address'))
    await settleFaked()

    expect(rows()[0]?.getAttribute('aria-label')).toBe('Copied')

    await vi.advanceTimersByTimeAsync(closeMilliseconds - 1)

    expect(closes).toBe(0)

    await vi.advanceTimersByTimeAsync(1)

    expect(closes).toBe(1)
    expect(rows()).toEqual([])
  })

  it('counts from the last copy when a second row is copied before it closes', async () => {
    holdSyncs(() => ({ ok: true, result: receiveAddresses() }))

    await showMenu()
    await open()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await click(buttonLabelled('Copy protected address'))
    await settleFaked()
    await vi.advanceTimersByTimeAsync(closeMilliseconds - 1)
    await click(buttonLabelled('Copy Bitcoin address'))
    await settleFaked()
    await vi.advanceTimersByTimeAsync(closeMilliseconds - 1)

    expect(writes).toEqual(['bcrt1pordinals', 'bcrt1qpayment'])
    expect(closes).toBe(0)

    await vi.advanceTimersByTimeAsync(1)

    expect(closes).toBe(1)
  })

  it('closes no menu the user closed and opened again since the copy', async () => {
    holdSyncs(() => ({ ok: true, result: receiveAddresses() }))

    await showMenu()
    await open()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await click(buttonLabelled('Copy protected address'))
    await settleFaked()
    await toggleMenu('Copy address', 'closed')
    await toggleMenu('Copy address', 'open')
    await settleFaked()
    await vi.advanceTimersByTimeAsync(closeMilliseconds)

    expect(closes).toBe(0)
    expect(rows()).toHaveLength(2)
  })

  it('keeps the protected address on the clipboard when a previous Bitcoin copy finishes later', async () => {
    const { requests, held } = serve((request) =>
      request.operation === 'wallet.receiveAddresses'
        ? { ok: true, result: receiveAddresses() }
        : 'hold',
    )
    await showMenu()
    await open()
    await click(buttonLabelled('Copy Bitcoin address'))
    await vi.waitFor(() =>
      expect(checkedRows(requests)).toEqual([{ paymentIndex: 0, address: 'bcrt1qpayment' }]),
    )
    await click(buttonLabelled('Copy protected address'))
    expect(writes).toEqual(['bcrt1pordinals'])

    held
      .find(({ request }) => request.operation === 'wallet.issueReceiveAddress')
      ?.respond({ ok: true, result: null })
    await settle()

    expect(writes).toEqual(['bcrt1pordinals'])
  })

  it('reads its rows again once the wallet refuses a copy, and keeps the reason', async () => {
    let refused = false

    const { requests } = holdSyncs((request) => {
      if (request.operation === 'wallet.issueReceiveAddress') {
        refused = true

        return { ok: false, error: givenOutAddressMessage }
      }

      return {
        ok: true,
        result: refused
          ? receiveAddresses({
              payment: 'bcrt1qnextpayment',
              paymentIndex: 1,
            })
          : receiveAddresses(),
      }
    })

    await showMenu()
    await open()
    await click(buttonLabelled('Copy Bitcoin address'))
    await settle()

    expect(writes).toEqual([])
    expect(requestsFor(requests, 'wallet.receiveAddresses')).toBe(2)
    expect(rowTexts().map((text) => text?.replace("Couldn't copy", ''))).toEqual([
      'Protectedbcrt1pordinals',
      'Bitcoinbcrt1qnextpayment',
    ])
    expect(alertText()).toBe(givenOutAddressMessage)
    expect(closes).toBe(0)
  })

  it("says why the rows didn't come when a refused copy's rows can't be read again", async () => {
    let refused = false

    holdSyncs((request) => {
      if (request.operation === 'wallet.issueReceiveAddress') {
        refused = true

        return { ok: false, error: givenOutAddressMessage }
      }

      return refused
        ? { ok: false, error: esploraUnreachableMessage }
        : { ok: true, result: receiveAddresses() }
    })

    await showMenu()
    await open()
    await click(buttonLabelled('Copy Bitcoin address'))
    await settle()

    expect(writes).toEqual([])
    expect(rows()).toEqual([])
    expect(alertText()).toBe(esploraUnreachableMessage)
  })

  it('copies nothing when a Bitcoin address can’t be given out, says why and stays open', async () => {
    holdSyncs((request) =>
      request.operation === 'wallet.issueReceiveAddress'
        ? { ok: false, error: 'Saffron is locked.' }
        : { ok: true, result: receiveAddresses() },
    )

    await showMenu()
    await open()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await click(buttonLabelled('Copy Bitcoin address'))
    await settleFaked()
    await vi.advanceTimersByTimeAsync(closeMilliseconds)

    expect(writes).toEqual([])
    expect(closes).toBe(0)
    expect(alertText()).toBe('Saffron is locked.')
    expect(rows()[1]?.textContent).toContain("Couldn't copy")
  })

  it('stays open with the reason when a row can’t be copied before an earlier copy closes it', async () => {
    holdSyncs((request) =>
      request.operation === 'wallet.issueReceiveAddress'
        ? { ok: false, error: 'Saffron is locked.' }
        : { ok: true, result: receiveAddresses() },
    )

    await showMenu()
    await open()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await click(buttonLabelled('Copy protected address'))
    await settleFaked()
    await click(buttonLabelled('Copy Bitcoin address'))
    await settleFaked()
    await vi.advanceTimersByTimeAsync(closeMilliseconds)

    expect(writes).toEqual(['bcrt1pordinals'])
    expect(closes).toBe(0)
    expect(alertText()).toBe('Saffron is locked.')
  })

  it('keeps the protected address available when the fresh Bitcoin address is outside the gap', async () => {
    holdSyncs(() => ({ ok: true, result: receiveAddresses({ payment: null }) }))

    await showMenu()
    await open()

    expect(rowTexts()).toEqual(['Protectedbcrt1pordinals'])
  })

  it('lists the one address of a single-address wallet', async () => {
    const state = walletState()

    appState.value = {
      ...state,
      wallets: state.wallets.map((wallet) => ({
        ...wallet,
        kind: 'private-key' as const,
        layout: 'single-address' as const,
      })),
    }
    holdSyncs(() => ({
      ok: true,
      result: receiveAddresses({
        ordinals: 'bcrt1qsingle',
        payment: 'bcrt1qsingle',
      }),
    }))

    await showMenu()
    await open()

    expect(rowTexts()).toEqual(['Addressbcrt1qsingle'])
    expect(rows()[0]?.getAttribute('aria-label')).toBe('Copy address')
  })

  it('asks again after a sync while it is open, and starts over each time it opens', async () => {
    let paid = false

    const { requests, held } = holdSyncs(() => ({
      ok: true,
      result: receiveAddresses(paid ? { payment: 'bcrt1qfresh', paymentIndex: 1 } : {}),
    }))

    await showMenu()
    await open()

    paid = true
    syncWallet()
    await settle()
    held.shift()?.respond({ ok: true, result: walletSnapshot({ syncedAt: 2 }) })
    await settle()

    expect(rowTexts()[1]).toBe('Bitcoinbcrt1qfresh')
    expect(requestsFor(requests, 'wallet.receiveAddresses')).toBe(2)

    await toggleMenu('Copy address', 'closed')

    expect(rows()).toEqual([])

    await open()

    expect(requestsFor(requests, 'wallet.receiveAddresses')).toBe(3)
  })

  it('asks for nothing while Home is kept behind another screen, and asks again once it is back', async () => {
    const { requests, held } = holdSyncs(() => ({ ok: true, result: receiveAddresses() }))
    const menuAt = (place: ScreenPlace) =>
      h(ScreenPlaceContext.Provider, { value: place }, h(AddressCopyMenu, {}))

    await show(menuAt('front'))
    await open()

    expect(requestsFor(requests, 'wallet.receiveAddresses')).toBe(1)

    await show(menuAt('behind'))
    syncWallet()
    await settle()
    held.shift()?.respond({ ok: true, result: walletSnapshot({ syncedAt: 2 }) })
    await settle()

    expect(requestsFor(requests, 'wallet.receiveAddresses')).toBe(1)

    await show(menuAt('front'))
    await settle()

    expect(requestsFor(requests, 'wallet.receiveAddresses')).toBe(2)
  })

  it('waits for a fresh read every time it opens', async () => {
    let asked = 0

    const { held } = serve((request) => {
      if (request.operation !== 'wallet.receiveAddresses') return 'hold'

      asked += 1

      return asked === 1 ? { ok: true, result: receiveAddresses() } : 'hold'
    })

    await showMenu()
    await open()
    await toggleMenu('Copy address', 'closed')

    expect(rows()).toEqual([])

    await open()

    expect(asked).toBe(2)
    expect(rows()).toEqual([])

    held
      .find(({ request }) => request.operation === 'wallet.receiveAddresses')
      ?.respond({ ok: true, result: receiveAddresses({ payment: 'bcrt1qfresh', paymentIndex: 1 }) })
    await settle()

    expect(rowTexts()[1]).toBe('Bitcoinbcrt1qfresh')
  })

  it('lists no Protected address it last read while a new primary is loading in the open menu', async () => {
    let asked = 0

    const { held } = serve((request) => {
      if (request.operation !== 'wallet.receiveAddresses') return 'hold'

      asked += 1

      return asked === 1 ? { ok: true, result: receiveAddresses() } : 'hold'
    })

    await showMenu()
    await open()
    await act(() => {
      appState.value = { ...walletState(), primaryOrdinalsAddress: 'bcrt1pchosen' }
    })
    await settle()

    expect(rowTexts()).toEqual(['Bitcoinbcrt1qpayment'])

    held
      .find(({ request }) => request.operation === 'wallet.receiveAddresses')
      ?.respond({ ok: true, result: receiveAddresses({ ordinals: 'bcrt1pchosen' }) })
    await settle()

    expect(rowTexts()[0]).toBe('Protectedbcrt1pchosen')
  })

  it('lists no address of the wallet before once another window switched wallets', async () => {
    let asked = 0

    serve((request) => {
      if (request.operation !== 'wallet.receiveAddresses') return 'hold'

      asked += 1

      return asked === 1 ? { ok: true, result: receiveAddresses() } : 'hold'
    })

    await showMenu()
    await open()

    expect(rowTexts()[1]).toBe('Bitcoinbcrt1qpayment')

    const state = walletState()
    const [first] = state.wallets

    if (!first) throw new Error('No wallet')

    await act(() => {
      appState.value = {
        ...state,
        wallets: [first, { ...first, id: 'second', name: 'second' }],
        activeWalletId: 'second',
        snapshot: walletSnapshot({ walletId: 'second', syncedAt: 2 }),
      }
    })
    await settle()

    expect(rows()).toEqual([])
    expect(buttonLabelled('Copy address')?.getAttribute('aria-expanded')).not.toBe('true')
  })

  it('says why the addresses didn’t come', async () => {
    holdSyncs(() => ({ ok: false, error: 'Saffron is locked.' }))

    await showMenu()
    await open()

    expect(rows()).toEqual([])
    expect(alertText()).toBe('Saffron is locked.')
  })

  it('focuses its first row once the rows are there', async () => {
    holdSyncs(() => ({ ok: true, result: receiveAddresses() }))
    await showMenu()

    const focused = await focusedDuring(open)

    expect(focused.map((row) => row.getAttribute('aria-label'))).toEqual(['Copy protected address'])
  })
})

describe("the header's copy menu under a mouse", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState()
    holdSyncs(() => ({ ok: true, result: receiveAddresses() }))
  })

  it('opens once a mouse comes over its button, where a click leaves it open', async () => {
    await showMenu()
    await point(buttonLabelled('Copy address'), 'pointerenter')
    await settle()

    expect(shows).toBe(1)
    expect(rows()).toHaveLength(2)
    expect(buttonLabelled('Copy address')?.getAttribute('popovertargetaction')).toBe('show')
    expect(buttonLabelled('Copy address')?.hasAttribute('title')).toBe(false)
  })

  it('closes once the mouse has left both its button and its rows', async () => {
    await showMenu()
    await point(buttonLabelled('Copy address'), 'pointerenter')
    await settle()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await point(buttonLabelled('Copy address'), 'pointerleave')
    await vi.advanceTimersByTimeAsync(hoverCloseMilliseconds - 1)
    await point(menuElement(), 'pointerenter')
    await vi.advanceTimersByTimeAsync(hoverCloseMilliseconds)

    expect(closes).toBe(0)

    await point(menuElement(), 'pointerleave')
    await vi.advanceTimersByTimeAsync(hoverCloseMilliseconds - 1)

    expect(closes).toBe(0)

    await vi.advanceTimersByTimeAsync(1)

    expect(closes).toBe(1)
    expect(rows()).toEqual([])
  })

  it('stays open under a mouse that leaves its rows for its button', async () => {
    await showMenu()
    await point(buttonLabelled('Copy address'), 'pointerenter')
    await settle()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await point(menuElement(), 'pointerleave')
    await point(buttonLabelled('Copy address'), 'pointerenter')
    await vi.advanceTimersByTimeAsync(hoverCloseMilliseconds)

    expect(closes).toBe(0)
  })

  it('opens and closes under no touch, which presses the button', async () => {
    await showMenu()
    await point(buttonLabelled('Copy address'), 'pointerenter', 'touch')

    expect(shows).toBe(0)

    await open()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await point(buttonLabelled('Copy address'), 'pointerleave', 'touch')
    await vi.advanceTimersByTimeAsync(hoverCloseMilliseconds)

    expect(closes).toBe(0)
  })
})

describe("Home's header", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    localStorage.clear()
    resetSyncTracking()
  })

  it('offers the copy menu before Lock, and asks for no address until it opens', async () => {
    appState.value = walletState()

    const { requests } = serve(() => 'hold')

    await show(h(HomeScreen, {}))

    const header = [...screen().querySelectorAll('header button[aria-label]')].map((button) =>
      button.getAttribute('aria-label'),
    )

    expect(header.slice(-3)).toEqual(['Copy address', 'Lock', 'More'])
    expect(requestsFor(requests, 'wallet.receiveAddresses')).toBe(0)
  })

  it('offers none before a first sync, after a failed one, or while a backup isn’t saved', async () => {
    const state = walletState()

    serve((request) =>
      request.operation === 'wallet.sync'
        ? { ok: false, error: esploraUnreachableMessage }
        : 'hold',
    )
    appState.value = { ...state, snapshot: null }
    await show(h(HomeScreen, {}))

    expect(buttonLabelled('Copy address')).toBeUndefined()

    appState.value = state
    await settle()

    expect(screen().textContent).toContain(esploraUnreachableMessage)
    expect(buttonLabelled('Copy address')).toBeUndefined()

    await show(null)
    fakeBrowser.reset()
    resetSyncTracking()
    serve(() => 'hold')
    appState.value = {
      ...state,
      wallets: state.wallets.map((wallet) => ({
        ...wallet,
        kind: 'miniscript' as const,
        backupStep: 'download' as const,
      })),
    }
    await show(h(HomeScreen, {}))

    expect(buttonLabelled('Lock')).toBeDefined()
    expect(buttonLabelled('Copy address')).toBeUndefined()
  })
})

describe("the header's copy menu with a real background", () => {
  let chain: FakeChain

  beforeEach(async () => {
    chain = await startWallet()
    resetSyncTracking()

    const route = createRouter(handlers, extension)

    fakeBrowser.runtime.onMessage.addListener((message, _sender, sendResponse) =>
      route(message, popup, sendResponse),
    )
    await syncActiveWallet()
    await refreshAppState()
  })

  it('copies no Bitcoin address a sync has found paid since its rows were drawn', async () => {
    await showMenu()
    await open()

    chain.fund(await paymentAddress('receive', 0), 1_000n)
    chain.fund(await paymentAddress('receive', 1), 1_000n)
    await syncActiveWallet()

    await click(buttonLabelled('Copy Bitcoin address'))
    await settle()

    expect(writes).toEqual([])
    expect(alertText()).toBe(paidAddressMessage)
  })

  it('lists no Bitcoin address it last read once another window gave out the next one', async () => {
    const given = await paymentAddress('receive', 1)

    watchShownAddress()
    await showMenu()
    await open()
    await toggleMenu('Copy address', 'closed')
    await newReceiveAddress()
    await toggleMenu('Copy address', 'open')

    // Nothing it last read, while the wallet's answer is on its way.
    expect(rows()).toEqual([])

    await settle()
    await click(buttonLabelled('Copy Bitcoin address'))
    await settle()

    expect(writes).toEqual([given])
  })

  it('refuses the Bitcoin row when another window advances it before the click', async () => {
    await showMenu()
    await open()

    const row = buttonLabelled('Copy Bitcoin address')
    await newReceiveAddress()
    await click(row)
    await settle()

    expect(writes).toEqual([])
    expect(alertText()).toBe(givenOutAddressMessage)
    expect(buttonLabelled('Copy Bitcoin address')?.textContent).toContain(
      await paymentAddress('receive', 1),
    )
  })
})
