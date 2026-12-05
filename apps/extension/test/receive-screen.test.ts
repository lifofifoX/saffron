import {
  gapLimit,
  receiveWindowFullMessage as gapRefusal,
  unusedAddressesMessage,
} from '@saffron/core'
import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { handlers } from '../src/background/handlers'
import { connectSite } from '../src/background/provider/connections'
import { commitDestinations, previewDestinations } from '../src/background/provider/market-account'
import { createRouter } from '../src/background/router'
import { reserveLocalPayouts } from '../src/background/services/local-payouts'
import { currentReceiveAddresses, newReceiveAddress } from '../src/background/services/receive'
import {
  esploraUnreachableMessage,
  readWalletCoins,
  syncActiveWallet,
} from '../src/background/services/sync'
import { requireActiveWallet } from '../src/background/services/wallets'
import type { OperationRequest, OperationResponse } from '../src/messaging/operations'
import { sessionKeys } from '../src/shared/storage-keys'
import type {
  ListedPaymentAddress,
  ReceiveAddresses,
  ShownPaymentAddress,
  WalletSnapshot,
} from '../src/shared/wallet-types'
import { shortenAddress } from '../src/ui/format/address'
import { usedAddressesNote, usedAddressNote } from '../src/ui/format/address-holdings'
import { showOnLedger } from '../src/ui/ledger/ledger-device'
import { primaryNote } from '../src/ui/pages/popup/protected-addresses-screen'
import { ReceiveScreen } from '../src/ui/pages/popup/receive-screen'
import {
  appState,
  refreshAppState,
  resetSyncTracking,
  syncWallet,
  watchSnapshots,
} from '../src/ui/stores/app'
import { watchShownAddress } from '../src/ui/stores/receive-addresses'
import type { FakeChain } from './fake-chain'
import {
  buttonLabelled,
  buttonNamed,
  click,
  focusedDuring,
  type HeldRequest,
  menuItemNamed,
  receiveAddresses,
  requestsFor,
  screen,
  serve,
  settle,
  show,
  snapshotUtxo,
  syncingPlaceholder,
  walletSnapshot,
  walletState,
} from './popup-render'
import { ordinalsAddress, paymentAddress, startWallet } from './service-setup'

vi.mock('../src/ui/ledger/ledger-device', () => ({ showOnLedger: vi.fn(async () => undefined) }))

const extension = { extensionId: 'saffron', extensionOrigin: 'chrome-extension://saffron/' }
const popup = { id: 'saffron', url: 'chrome-extension://saffron/popup.html' }

// Receive opens at this time, after the sync of the snapshot walletState() holds.
const openedAt = 1_000_000

function syncedMinutesLater(minutes: number): WalletSnapshot {
  return walletSnapshot({ syncedAt: openedAt + minutes * 60_000 })
}

function receiveAnswer(
  payment: string,
  overrides: Partial<ReceiveAddresses> = {},
): OperationResponse {
  return { ok: true, result: receiveAddresses({ payment, ...overrides }) }
}

function title(): string | null {
  return screen().querySelector('h1')?.textContent ?? null
}

// What stands under a protected address on Receive, and opens the page of them.
function place(): Element | undefined {
  return screen().querySelector('[data-testid="protected-address-place"]') ?? undefined
}

// The rows of the page of protected addresses, in order.
function rows(): HTMLButtonElement[] {
  return [...screen().querySelectorAll<HTMLButtonElement>('[data-testid="protected-address-row"]')]
}

// What stands under the payment address on Receive, and opens the page of them.
function paymentPlace(): Element | undefined {
  return screen().querySelector('[data-testid="payment-address-place"]') ?? undefined
}

// What Receive says under a payment address that has been used.
function usedNote(): string | null {
  return screen().querySelector('[data-testid="used-address-note"]')?.textContent ?? null
}

// The rows of the page of payment addresses, in the order they were given out.
function paymentRows(): HTMLButtonElement[] {
  return [...screen().querySelectorAll<HTMLButtonElement>('[data-testid="payment-address-row"]')]
}

// The colour of the dot before what each payment row holds.
function stateDots(): (string | undefined)[] {
  return [...screen().querySelectorAll('[data-testid="payment-address-state"]')].map((dot) =>
    [...dot.classList].find((name) => name.startsWith('bg-')),
  )
}

// What the copy marks of a page of addresses are named, a row each: its label, or its reply.
function copyMarks(): (string | null)[] {
  return [...screen().querySelectorAll('button[title^="Copy address "]')].map((mark) =>
    mark.getAttribute('aria-label'),
  )
}

// A clipboard that keeps what is written to it, until it is told to refuse.
function stubClipboard() {
  const copied: string[] = []
  let refusing = false

  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async (text: string) => {
        if (refusing) throw new Error('Document is not focused.')

        copied.push(text)
      },
    },
  })

  return {
    copied,
    refuse: () => {
      refusing = true
    },
  }
}

// The payment addresses up to this index, of which the first ones have been paid.
function paymentsUpTo(newest: number, paid = 2): ListedPaymentAddress[] {
  return Array.from({ length: newest + 1 }, (_, index) => ({
    index,
    address: `bcrt1qpayment${index}`,
    used: index < paid,
  }))
}

function paymentAnswer(newest: number, paid = 2): OperationResponse {
  return receiveAnswer(`bcrt1qpayment${newest}`, {
    paymentIndex: newest,
    paymentAddresses: paymentsUpTo(newest, paid),
  })
}

// An option of the menu of the address at this place, from 1.
function option(position: number, name: string): HTMLButtonElement | undefined {
  return menuItemNamed(`Options for address ${position}`, name)
}

function holdSyncs(answer: (request: OperationRequest) => OperationResponse | 'hold') {
  return serve((request) => {
    if (request.operation === 'wallet.sync') return 'hold'

    return answer(request)
  })
}

function shownAddress(): string | null {
  return screen().querySelector('[data-testid="receive-address"]')?.textContent ?? null
}

async function finishSync(held: HeldRequest[], response: OperationResponse) {
  const sync = held.shift()

  if (!sync) throw new Error('No sync is running')

  sync.respond(response)
  await settle()
}

describe('Receive screen', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    vi.useFakeTimers({ toFake: ['Date'], now: openedAt })
  })

  afterEach(async () => {
    await show(null)
    vi.useRealTimers()
  })

  it('offers the ordinals address as Protected, for inscriptions and rare sats', async () => {
    appState.value = walletState()
    holdSyncs(() => receiveAnswer('bcrt1qshown'))

    await show(h(ReceiveScreen, {}))
    await settle()

    const tabs = [...screen().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)

    expect(tabs).toEqual(['Bitcoin', 'Protected'])

    await click(buttonNamed('Protected'))

    expect(shownAddress()).toBe('bcrt1pordinals')
    expect(screen().textContent).toContain('For inscriptions and rare sats.')
    expect(screen().textContent).not.toContain('Never spent by default')
    expect(place()?.textContent).toBe('Address 1 of 1')
    expect(buttonNamed('New address')).toBeUndefined()
  })

  it('lists the protected addresses behind the opener, and shows the one a row picks without changing the primary', async () => {
    const added = 4
    let indexes = [0, added, 7]
    let primary = 0

    const state = walletState({
      utxos: [
        snapshotUtxo({ address: 'bcrt1pordinals0', role: 'ordinals', inscriptionCount: 2 }),
        snapshotUtxo({ address: 'bcrt1pordinals0', role: 'ordinals', inscriptionCount: 1 }),
        snapshotUtxo({ address: 'bcrt1pordinals7', role: 'ordinals' }),
      ],
    })

    await fakeBrowser.storage.session.set({
      [sessionKeys.snapshot('first', 'regtest')]: state.snapshot,
    })
    appState.value = state

    const { requests } = holdSyncs((request) => {
      const { index } = (request.payload ?? {}) as { index: number }

      if (request.operation === 'wallet.chooseOrdinalsAddress') primary = index

      if (request.operation === 'wallet.removeOrdinalsAddress') {
        indexes = indexes.filter((listed) => listed !== index)
      }

      if (request.operation === 'app.state') {
        return {
          ok: true,
          result: { ...state, primaryOrdinalsAddress: `bcrt1pordinals${primary}` },
        }
      }

      return receiveAnswer('bcrt1qshown', {
        ordinals: `bcrt1pordinals${primary}`,
        ordinalsIndex: primary,
        ordinalsAddresses: indexes.map((listed) => ({
          index: listed,
          address: `bcrt1pordinals${listed}`,
          removable: listed === added,
        })),
      })
    })
    const sent = (operation: string) =>
      requests.filter((request) => request.operation === operation).map(({ payload }) => payload)

    await show(h(ReceiveScreen, {}))
    await settle()

    expect(place()).toBeUndefined()

    await click(buttonNamed('Protected'))

    expect(shownAddress()).toBe('bcrt1pordinals0')
    expect(place()?.textContent).toBe('Address 1 of 3Primary')
    expect(buttonNamed('New address')).toBeUndefined()

    // The page opens on the row of the address Receive shows.
    const opened = await focusedDuring(() => click(place()))

    expect(title()).toBe('Protected addresses')
    expect(screen().textContent).toContain(primaryNote)
    expect(rows().map((row) => row.textContent)).toEqual([
      'Address 1bcrt1pordinals0Primary3 inscriptionsShown on Receive',
      'Address 2bcrt1pordinals4Empty',
      'Address 3bcrt1pordinals71 coin',
    ])
    expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual(['true', null, null])
    expect(opened).toEqual([rows()[0]])
    expect(buttonNamed('New address')).toBeDefined()

    // An option that can't be picked says why.
    expect(option(1, 'Make primaryAlready the primary')?.disabled).toBe(true)
    expect(option(1, 'RemoveThe first address stays')?.disabled).toBe(true)
    expect(option(2, 'Make primary')?.disabled).toBe(false)
    expect(option(2, 'Remove')?.disabled).toBe(false)
    expect(option(3, 'RemoveAlready used')?.disabled).toBe(true)

    // A row leaves with its page, so focus moves to the address it chose.
    const picked = await focusedDuring(() => click(rows()[2]))

    expect(title()).toBe('Receive')
    expect(shownAddress()).toBe('bcrt1pordinals7')
    expect(place()?.textContent).toBe('Address 3 of 3')
    expect(sent('wallet.chooseOrdinalsAddress')).toEqual([])
    expect(picked.map((element) => element.textContent)).toEqual(['bcrt1pordinals7'])

    await click(place())
    await click(option(3, 'Make primary'))
    await settle()

    expect(sent('wallet.chooseOrdinalsAddress')).toEqual([{ index: 7 }])
    expect(title()).toBe('Protected addresses')
    expect(rows().map((row) => row.textContent?.includes('Primary'))).toEqual([false, false, true])
    expect(option(3, 'Make primaryAlready the primary')?.disabled).toBe(true)
    expect(appState.value?.primaryOrdinalsAddress).toBe('bcrt1pordinals7')

    // A removed row takes its menu with it, so focus moves to the row before.
    const removed = await focusedDuring(async () => {
      await click(option(2, 'Remove'))
      await settle()
    })

    expect(sent('wallet.removeOrdinalsAddress')).toEqual([{ index: added }])
    expect(rows().map((row) => row.textContent)).toEqual([
      'Address 1bcrt1pordinals03 inscriptions',
      'Address 2bcrt1pordinals7Primary1 coinShown on Receive',
    ])
    expect(removed).toEqual([rows()[0]])

    // Back goes to Receive, and to what opened the page.
    const closed = await focusedDuring(() => click(buttonLabelled('Back')))

    expect(title()).toBe('Receive')
    expect(shownAddress()).toBe('bcrt1pordinals7')
    expect(place()?.textContent).toBe('Address 2 of 2Primary')
    expect(closed).toEqual([place()])
  })

  it('lists the bitcoin addresses behind the opener in order, the fresh one marked, and shows the one a row picks', async () => {
    let newest = 3

    appState.value = walletState({
      utxos: [
        snapshotUtxo({ address: 'bcrt1qpayment0', value: '10000' }),
        snapshotUtxo({
          address: 'bcrt1qpayment0',
          value: '5000',
          outpoint: `${'b'.repeat(64)}:1`,
        }),
        snapshotUtxo({ address: 'bcrt1pordinals', role: 'ordinals', value: '546' }),
      ],
    })

    const { requests } = holdSyncs((request) => {
      if (request.operation === 'wallet.newReceiveAddress') newest += 1

      return paymentAnswer(newest)
    })
    const changes = () =>
      requests
        .map(({ operation }) => operation)
        .filter((operation) => !['wallet.receiveAddresses', 'wallet.sync'].includes(operation))

    await show(h(ReceiveScreen, {}))
    await settle()

    expect(
      requests.find((request) => request.operation === 'wallet.receiveAddresses')?.payload,
    ).toEqual({ listsPayments: true })
    expect(shownAddress()).toBe('bcrt1qpayment3')
    expect(paymentPlace()?.textContent).toBe('Address 4 of 4')
    expect(usedNote()).toBeNull()
    expect(place()).toBeUndefined()

    // The page opens on the row of the address Receive shows.
    const opened = await focusedDuring(() => click(paymentPlace()))

    expect(title()).toBe('Bitcoin addresses')
    expect(screen().textContent).toContain(usedAddressesNote)
    // Only the newest one is the fresh one, though the one before it is unused too.
    expect(paymentRows().map((row) => row.textContent)).toEqual([
      'Address 1bcrt1qpayment02 coins0.00015',
      'Address 2bcrt1qpayment1Used',
      'Address 3bcrt1qpayment2Unused',
      'Address 4bcrt1qpayment3FreshUnusedShown on Receive',
    ])
    expect(paymentRows().map((row) => row.getAttribute('aria-current'))).toEqual([
      null,
      null,
      null,
      'true',
    ])
    expect(opened).toEqual([paymentRows()[3]])
    expect(buttonNamed('New address')).toBeUndefined()

    // A row's dot is in the colour of what it says: bitcoin on the address, a used one's caution,
    // and nothing yet. Only Used takes its dot's colour, so it never reads as Unused.
    expect(stateDots()).toEqual([
      'bg-bitcoin',
      'bg-warning',
      'bg-content-faint',
      'bg-content-faint',
    ])
    expect(
      paymentRows().map((row) => row.querySelector('.text-warning')?.textContent ?? null),
    ).toEqual([null, 'Used', null, null])

    // A row leaves with its page, so focus moves to the address it chose. It changes nothing.
    const picked = await focusedDuring(() => click(paymentRows()[0]))

    expect(title()).toBe('Receive')
    expect(shownAddress()).toBe('bcrt1qpayment0')
    expect(paymentPlace()?.textContent).toBe('Address 1 of 4Used')
    expect(usedNote()).toBe(usedAddressNote)
    expect(picked.map((element) => element.textContent)).toEqual(['bcrt1qpayment0'])
    expect(changes()).toEqual([])

    await click(paymentPlace())

    expect(paymentRows().map((row) => row.getAttribute('aria-current'))).toEqual([
      'true',
      null,
      null,
      null,
    ])

    // Back goes to Receive, and to what opened the page.
    const closed = await focusedDuring(() => click(buttonLabelled('Back')))

    expect(title()).toBe('Receive')
    expect(shownAddress()).toBe('bcrt1qpayment0')
    expect(closed).toEqual([paymentPlace()])

    // A new address shows in the picked one's place.
    await click(buttonNamed('New address'))
    await settle()

    expect(changes()).toEqual(['wallet.newReceiveAddress'])
    expect(shownAddress()).toBe('bcrt1qpayment4')
    expect(paymentPlace()?.textContent).toBe('Address 5 of 5')
    expect(usedNote()).toBeNull()
  })

  it('lists Bitcoin addresses directly on Receive when no fresh address is in the gap', async () => {
    appState.value = walletState({
      utxos: [snapshotUtxo({ address: 'bcrt1qpayment22', value: '150000' })],
    })
    holdSyncs(() => ({
      ok: true,
      result: receiveAddresses({
        payment: null,
        paymentIndex: 20,
        // An older wallet already issued the address at the now-blocked index.
        paymentAddresses: [
          ...paymentsUpTo(19, 0),
          { index: 20, address: 'bcrt1qpayment20', used: false, unavailable: true },
          { index: 22, address: 'bcrt1qpayment22', used: true, unavailable: true },
        ],
      }),
    }))
    await show(h(ReceiveScreen, {}))
    await settle()

    expect(title()).toBe('Receive')
    expect(paymentRows()).toHaveLength(22)
    expect(screen().textContent).not.toContain(gapRefusal)
    expect(screen().textContent).not.toContain('Use a fresh address each time.')
    expect(shownAddress()).toBeNull()
    expect(buttonNamed('New address')).toBeUndefined()
    expect(paymentRows().at(-1)?.textContent).toContain('1 coin0.0015')
    expect(screen().textContent).not.toContain('Fresh')
    expect(copyMarks()).toContain('Copy address 20')
    expect(copyMarks()).not.toContain('Copy address 21')
    await click(buttonNamed('Protected'))
    expect(shownAddress()).toBe('bcrt1pordinals')
    await click(buttonNamed('Bitcoin'))
    await click(paymentRows()[19])
    expect(shownAddress()).toBe('bcrt1qpayment19')
    expect(buttonNamed('Copy address')).toBeDefined()
    await click(paymentPlace())
    await click(paymentRows()[20])
    expect(shownAddress()).toBe('bcrt1qpayment20')
    expect(screen().textContent).toContain('History only.')
    expect(screen().textContent).toContain('choose an address with a copy button')
    expect(buttonNamed('Copy address')).toBeUndefined()
    expect(screen().querySelector('[aria-label="QR code for bcrt1qpayment20"]')).toBeNull()
    await click(paymentPlace())
    await click(paymentRows().at(-1))
    expect(shownAddress()).toBe('bcrt1qpayment22')
    expect(paymentPlace()?.textContent).toBe('Address 23Used')
    expect(usedNote()).toBeNull()
    expect(buttonNamed('Copy address')).toBeUndefined()
    await click(buttonNamed('Protected'))
    expect(shownAddress()).toBe('bcrt1pordinals')
  })

  it('withdraws a historical Bitcoin QR as soon as its recovery window narrows', async () => {
    appState.value = walletState()
    const paymentIndex = gapLimit + 1
    const address = `bcrt1qpayment${gapLimit}`
    const answer = receiveAddresses({
      payment: null,
      paymentIndex,
      paymentAddresses: paymentsUpTo(gapLimit),
    })
    let refreshing = false
    holdSyncs(() => (refreshing ? 'hold' : { ok: true, result: answer }))

    watchShownAddress()
    await show(h(ReceiveScreen, {}))
    await settle()
    await click(paymentRows()[gapLimit])
    await settle()
    const qr = () => screen().querySelector(`[aria-label="QR code for ${address}"]`)
    expect(qr()).not.toBeNull()
    expect(buttonNamed('Copy address')).toBeDefined()

    refreshing = true
    await hearShown(paymentIndex, { lastRecoverableIndex: gapLimit - 1 })
    expect(shownAddress()).toBe(address)
    expect(qr()).toBeNull()
    expect(buttonNamed('Copy address')).toBeUndefined()
  })

  it('marks no bitcoin address as the fresh one while the newest has been paid', async () => {
    appState.value = walletState()
    holdSyncs(() => paymentAnswer(1, 2))

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(paymentPlace())

    expect(paymentRows().map((row) => row.textContent)).toEqual([
      'Address 1bcrt1qpayment0Used',
      'Address 2bcrt1qpayment1UsedShown on Receive',
    ])
  })

  it('copies a bitcoin address from its row, which stays on its page and asks the wallet nothing', async () => {
    const clipboard = stubClipboard()

    appState.value = walletState()

    const { requests } = holdSyncs(() => paymentAnswer(3))

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(paymentPlace())

    const asked = requests.length

    // A row's mark is named by the address's place, as the row is.
    expect(copyMarks()).toEqual([
      'Copy address 1',
      'Copy address 2',
      'Copy address 3',
      'Copy address 4',
    ])

    await click(buttonLabelled('Copy address 1'))
    await settle()

    expect(clipboard.copied).toEqual(['bcrt1qpayment0'])
    expect(copyMarks()).toEqual(['Copied', 'Copy address 2', 'Copy address 3', 'Copy address 4'])
    expect(title()).toBe('Bitcoin addresses')
    expect(paymentRows().map((row) => row.getAttribute('aria-current'))).toEqual([
      null,
      null,
      null,
      'true',
    ])
    expect(requests).toHaveLength(asked)

    // A copy the clipboard refused says so in its row.
    clipboard.refuse()
    await click(buttonLabelled('Copy address 4'))
    await settle()

    expect(clipboard.copied).toEqual(['bcrt1qpayment0'])
    expect(paymentRows()[3]?.parentElement?.textContent).toContain("Couldn't copy")
    vi.unstubAllGlobals()
  })

  it('copies a protected address from its row, beside its menu, and asks the wallet nothing', async () => {
    const clipboard = stubClipboard()

    appState.value = walletState()

    const { requests } = holdSyncs(() =>
      receiveAnswer('bcrt1qshown', {
        ordinals: 'bcrt1pordinals0',
        ordinalsIndex: 0,
        ordinalsAddresses: [
          { index: 0, address: 'bcrt1pordinals0', removable: false },
          { index: 4, address: 'bcrt1pordinals4', removable: true },
        ],
      }),
    )

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Protected'))
    await click(place())

    const asked = requests.length

    // A row's mark is named by its place in the list, as its menu is.
    expect(copyMarks()).toEqual(['Copy address 1', 'Copy address 2'])
    expect(option(2, 'Remove')).toBeDefined()

    await click(buttonLabelled('Copy address 2'))
    await settle()

    expect(clipboard.copied).toEqual(['bcrt1pordinals4'])
    expect(copyMarks()).toEqual(['Copy address 1', 'Copied'])
    expect(title()).toBe('Protected addresses')
    expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual(['true', null])
    expect(requests).toHaveLength(asked)
    vi.unstubAllGlobals()
  })

  it('keeps showing a picked bitcoin address after a sync, and moves on from the newest though its row was pressed', async () => {
    let newest = 2

    appState.value = walletState()

    const { held } = holdSyncs(() => paymentAnswer(newest))

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(paymentPlace())
    await click(paymentRows()[2])

    expect(shownAddress()).toBe('bcrt1qpayment2')

    newest = 3
    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })

    expect(shownAddress()).toBe('bcrt1qpayment3')
    expect(paymentPlace()?.textContent).toBe('Address 4 of 4')

    await click(paymentPlace())
    await click(paymentRows()[2])

    expect(shownAddress()).toBe('bcrt1qpayment2')

    newest = 4
    syncWallet()
    await finishSync(held, { ok: true, result: syncedMinutesLater(2) })

    expect(shownAddress()).toBe('bcrt1qpayment2')
    expect(paymentPlace()?.textContent).toBe('Address 3 of 5')
  })

  it('moves on from a bitcoin address picked while unused once a sync finds it paid, and not from one picked as used', async () => {
    let paid = 2

    appState.value = walletState()

    const { held } = holdSyncs(() => paymentAnswer(4, paid))

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(paymentPlace())
    await click(paymentRows()[2])

    expect(shownAddress()).toBe('bcrt1qpayment2')
    expect(usedNote()).toBeNull()

    paid = 3
    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })

    expect(shownAddress()).toBe('bcrt1qpayment4')
    expect(paymentPlace()?.textContent).toBe('Address 5 of 5')
    expect(usedNote()).toBeNull()

    await click(paymentPlace())
    await click(paymentRows()[2])

    expect(shownAddress()).toBe('bcrt1qpayment2')
    expect(usedNote()).not.toBeNull()

    syncWallet()
    await finishSync(held, { ok: true, result: syncedMinutesLater(2) })

    expect(shownAddress()).toBe('bcrt1qpayment2')
    expect(paymentPlace()?.textContent).toBe('Address 3 of 5Used')
  })

  it('closes the page of bitcoin addresses when a sync fails', async () => {
    appState.value = walletState()

    const { held } = holdSyncs(() => paymentAnswer(1))

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(paymentPlace())

    expect(title()).toBe('Bitcoin addresses')

    await finishSync(held, { ok: false, error: esploraUnreachableMessage })

    expect(title()).toBe('Receive')
    expect(shownAddress()).toBeNull()
    expect(paymentPlace()).toBeUndefined()
  })

  it('shows the address listed before one it showed, once that one is removed', async () => {
    let listed = [
      { index: 0, address: 'bcrt1pordinals', removable: false },
      { index: 1, address: 'bcrt1padded', removable: true },
      { index: 2, address: 'bcrt1pnewest', removable: true },
      { index: 3, address: 'bcrt1plast', removable: true },
    ]

    appState.value = walletState()
    holdSyncs((request) => {
      const { index } = (request.payload ?? {}) as { index: number }

      if (request.operation === 'app.state') return { ok: true, result: walletState() }

      if (request.operation === 'wallet.removeOrdinalsAddress') {
        listed = listed.filter((entry) => entry.index !== index)
      }

      return receiveAnswer('bcrt1qshown', { ordinalsAddresses: listed })
    })

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Protected'))
    await click(place())
    await click(rows()[2])

    expect(shownAddress()).toBe('bcrt1pnewest')

    // Removing another address leaves the one shown as it is.
    await click(place())
    await click(option(4, 'Remove'))
    await settle()

    expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual([null, null, 'true'])

    // The one before it is not the primary, which Receive would show had nothing been picked.
    await click(option(3, 'Remove'))
    await settle()

    expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual([null, 'true'])

    await click(buttonLabelled('Back'))

    expect(shownAddress()).toBe('bcrt1padded')
    expect(place()?.textContent).toBe('Address 2 of 2')
  })

  it('closes the page of protected addresses when a sync fails, and keeps it closed after one succeeds', async () => {
    appState.value = walletState()

    const { held } = holdSyncs(() => receiveAnswer('bcrt1qshown'))

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Protected'))
    await click(place())

    expect(title()).toBe('Protected addresses')

    await finishSync(held, { ok: false, error: esploraUnreachableMessage })

    expect(title()).toBe('Receive')
    expect(shownAddress()).toBeNull()
    expect(screen().querySelector('[data-testid="sync-error"]')?.textContent).toBe(
      esploraUnreachableMessage,
    )

    await click(buttonNamed('Try again'))
    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })

    expect(title()).toBe('Receive')
    expect(shownAddress()).toBe('bcrt1pordinals')
  })

  it('shows a protected address added from the page of them, and says there why one was refused', async () => {
    let refused = false
    let answer = receiveAnswer('bcrt1qshown')

    appState.value = walletState()

    const { requests } = holdSyncs((request) => {
      if (request.operation !== 'wallet.newOrdinalsAddress') return answer
      if (refused) return { ok: false, error: unusedAddressesMessage }

      answer = receiveAnswer('bcrt1qshown', {
        ordinalsAddresses: [
          { index: 0, address: 'bcrt1pordinals', removable: false },
          { index: 1, address: 'bcrt1padded', removable: true },
        ],
      })
      return answer
    })

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Protected'))
    await click(place())

    // New address leaves with its page, so focus moves to the address it added.
    const added = await focusedDuring(async () => {
      await click(buttonNamed('New address'))
      await settle()
    })

    expect(requestsFor(requests, 'wallet.newReceiveAddress')).toBe(0)
    expect(title()).toBe('Receive')
    expect(shownAddress()).toBe('bcrt1padded')
    expect(place()?.textContent).toBe('Address 2 of 2')
    expect(added.map((element) => element.textContent)).toEqual(['bcrt1padded'])

    refused = true
    await click(place())
    await click(buttonNamed('New address'))
    await settle()

    expect(title()).toBe('Protected addresses')
    expect(screen().querySelector('[role="alert"]')?.textContent).toBe(unusedAddressesMessage)

    await click(buttonLabelled('Back'))

    expect(shownAddress()).toBe('bcrt1padded')
    expect(screen().querySelector('[role="alert"]')).toBeNull()
  })

  it('makes one change at a time, and shows the address it added, not one a sync listed meanwhile', async () => {
    const listed = [
      { index: 0, address: 'bcrt1pordinals', removable: false },
      { index: 1, address: 'bcrt1padded', removable: true },
    ]

    appState.value = walletState()

    const { requests, held } = holdSyncs((request) => {
      if (request.operation === 'wallet.newOrdinalsAddress') return 'hold'

      return receiveAnswer('bcrt1qshown', { ordinalsAddresses: listed })
    })

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Protected'))
    await click(place())
    await click(buttonNamed('New address'))
    await settle()

    expect(buttonNamed('New address')?.getAttribute('aria-busy')).toBe('true')
    expect(buttonNamed('New address')?.getAttribute('aria-disabled')).toBe('true')

    await click(option(2, 'Make primary'))
    await click(option(2, 'Remove'))
    await click(buttonNamed('New address'))
    await settle()

    expect(title()).toBe('Protected addresses')
    expect(requestsFor(requests, 'wallet.newOrdinalsAddress')).toBe(1)
    expect(requestsFor(requests, 'wallet.chooseOrdinalsAddress')).toBe(0)
    expect(requestsFor(requests, 'wallet.removeOrdinalsAddress')).toBe(0)

    held
      .find(({ request }) => request.operation === 'wallet.newOrdinalsAddress')
      ?.respond(
        receiveAnswer('bcrt1qshown', {
          ordinalsAddresses: [
            ...listed,
            { index: 2, address: 'bcrt1ppaid', removable: false },
            { index: 3, address: 'bcrt1pnewest', removable: true },
          ],
        }),
      )
    await settle()

    expect(shownAddress()).toBe('bcrt1pnewest')
    expect(place()?.textContent).toBe('Address 4 of 4')
  })

  it('tells a miniscript wallet that other wallets might spend its protected address', async () => {
    const state = walletState()

    appState.value = {
      ...state,
      wallets: state.wallets.map((wallet) => ({ ...wallet, kind: 'miniscript' as const })),
    }
    holdSyncs(() => receiveAnswer('bcrt1qshown', { ordinalsChain: false }))

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Protected'))

    expect(screen().textContent).toContain(
      'Saffron never spends it by default, but other wallets might.',
    )
    expect(screen().textContent).not.toContain('rare sats')
    expect(place()).toBeUndefined()
    expect(buttonNamed('New address')).toBeUndefined()
  })

  it('has a Ledger show the address on the screen, at its own index on its lane', async () => {
    const state = walletState()

    appState.value = {
      ...state,
      wallets: state.wallets.map((wallet) => ({ ...wallet, kind: 'ledger' as const })),
    }
    holdSyncs(() =>
      receiveAnswer('bcrt1qshown', {
        ordinals: 'bcrt1pprimary',
        ordinalsIndex: 2,
        ordinalsAddresses: [
          { index: 0, address: 'bcrt1pfirst', removable: false },
          { index: 2, address: 'bcrt1pprimary', removable: false },
        ],
        paymentIndex: 5,
      }),
    )

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Show on Ledger'))
    await settle()

    expect(showOnLedger).toHaveBeenLastCalledWith('payment', 'receive', 5, 'bcrt1qshown')

    await click(buttonNamed('Protected'))
    await click(buttonNamed('Show on Ledger'))
    await settle()

    expect(showOnLedger).toHaveBeenLastCalledWith('ordinals', 'receive', 2, 'bcrt1pprimary')

    await click(place())
    await click(rows()[0])
    await click(buttonNamed('Show on Ledger'))
    await settle()

    expect(showOnLedger).toHaveBeenLastCalledWith('ordinals', 'receive', 0, 'bcrt1pfirst')

    await click(buttonNamed('Bitcoin'))
    await click(paymentPlace())
    await click(paymentRows()[2])
    await click(buttonNamed('Show on Ledger'))
    await settle()

    expect(showOnLedger).toHaveBeenLastCalledWith('payment', 'receive', 2, 'bcrt1qearlier2')
  })

  it('shows the address before its sync lands, and asks again after each successful one', async () => {
    let paid = false

    appState.value = walletState()

    const { requests, held } = holdSyncs(() => receiveAnswer(paid ? 'bcrt1qnext' : 'bcrt1qshown'))

    await show(h(ReceiveScreen, {}))
    await settle()

    expect(shownAddress()).toBe('bcrt1qshown')
    expect(buttonNamed('Copy address')).toBeDefined()
    expect(syncingPlaceholder()).toBeNull()

    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })

    expect(shownAddress()).toBe('bcrt1qshown')

    paid = true
    syncWallet()
    await finishSync(held, { ok: true, result: syncedMinutesLater(2) })

    expect(shownAddress()).toBe('bcrt1qnext')
    expect(
      requests
        .filter((request) => request.operation === 'wallet.receiveAddresses')
        .map((request) => request.payload),
    ).toEqual([{ listsPayments: true }, { listsPayments: true }, { listsPayments: true }])
  })

  it('says Copied on the button after a copy, with no line under it, and starts over for another address', async () => {
    let paid = false

    appState.value = walletState()
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => undefined } })

    const { held } = holdSyncs(() =>
      receiveAnswer(paid ? 'bcrt1qnextaddress' : 'bcrt1qshownaddress'),
    )

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Copy address'))
    await settle()

    expect(buttonNamed('Copied')?.querySelector('svg')).not.toBeNull()
    expect(buttonNamed('Copy address')).toBeUndefined()
    expect(screen().textContent).not.toContain('ends in')

    paid = true
    syncWallet()
    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })

    expect(shownAddress()).toBe('bcrt1qnextaddress')
    expect(buttonNamed('Copy address')).toBeDefined()
    expect(buttonNamed('Copied')).toBeUndefined()
    vi.unstubAllGlobals()
  })

  it('shows the sync error instead of an address until a sync succeeds', async () => {
    appState.value = walletState()

    const { held } = holdSyncs(() => receiveAnswer('bcrt1qshown'))

    await show(h(ReceiveScreen, {}))
    await settle()
    await finishSync(held, { ok: false, error: esploraUnreachableMessage })

    expect(shownAddress()).toBeNull()
    expect(screen().querySelector('[data-testid="sync-error"]')?.textContent).toBe(
      esploraUnreachableMessage,
    )

    await click(buttonNamed('Try again'))
    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })

    expect(shownAddress()).toBe('bcrt1qshown')
    expect(screen().textContent).not.toContain(esploraUnreachableMessage)
  })

  it("shows that it is syncing until the wallet's first sync", async () => {
    let synced = false

    appState.value = { ...walletState(), snapshot: null }

    const { held } = holdSyncs(() =>
      synced ? receiveAnswer('bcrt1qshown') : { ok: true, result: null },
    )

    await show(h(ReceiveScreen, {}))
    await settle()

    expect(shownAddress()).toBeNull()
    expect(buttonNamed('Copy address')).toBeUndefined()
    // Only the skeleton, with no message beyond what a screen reader hears.
    expect(syncingPlaceholder()?.textContent).toBe('Syncing')

    synced = true
    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })

    expect(shownAddress()).toBe('bcrt1qshown')
    expect(syncingPlaceholder()).toBeNull()
  })

  it('shows why a new address was refused and keeps the shown one', async () => {
    appState.value = walletState()

    const { held } = holdSyncs((request) =>
      request.operation === 'wallet.newReceiveAddress'
        ? { ok: false, error: gapRefusal }
        : receiveAnswer('bcrt1qshown'),
    )

    await show(h(ReceiveScreen, {}))
    await settle()
    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })
    await click(buttonNamed('New address'))
    await settle()

    expect(shownAddress()).toBe('bcrt1qshown')
    expect(screen().querySelector('[role="alert"]')?.textContent).toBe(gapRefusal)
  })

  it('asks on opening and once per successful sync, even when its snapshot arrives first', async () => {
    appState.value = walletState()

    const { requests, held } = holdSyncs(() => receiveAnswer('bcrt1qshown'))
    const synced = syncedMinutesLater(1)

    watchSnapshots()
    await show(h(ReceiveScreen, {}))
    await settle()
    await fakeBrowser.storage.session.set({ [sessionKeys.snapshot('first', 'regtest')]: synced })
    await settle()
    await finishSync(held, { ok: true, result: synced })

    expect(requestsFor(requests, 'wallet.receiveAddresses')).toBe(2)
  })

  it('waits for the new read before showing a QR code or copy button when reopened', async () => {
    let asked = 0

    appState.value = walletState()

    const { held } = holdSyncs((request) => {
      if (request.operation !== 'wallet.receiveAddresses') return receiveAnswer('bcrt1qshown')

      asked += 1

      return asked === 1 ? receiveAnswer('bcrt1qshown') : 'hold'
    })

    await show(h(ReceiveScreen, {}))
    await settle()
    expect(shownAddress()).toBe('bcrt1qshown')
    await show(null)
    await show(h(ReceiveScreen, {}))

    expect(shownAddress()).toBeNull()
    expect(screen().querySelector('[aria-label^="QR code for"]')).toBeNull()
    expect(buttonNamed('Copy address')).toBeUndefined()
    expect(asked).toBe(2)

    held
      .find(({ request }) => request.operation === 'wallet.receiveAddresses')
      ?.respond(receiveAnswer('bcrt1qmoved'))
    await settle()

    expect(shownAddress()).toBe('bcrt1qmoved')
  })

  // The service worker says which payment address Receive shows whenever it moves.
  async function hearShown(
    paymentIndex: number,
    limits: Pick<ShownPaymentAddress, 'lastRecoverableIndex'> = {},
  ): Promise<void> {
    const told: ShownPaymentAddress = {
      walletId: 'first',
      network: 'regtest',
      paymentIndex,
      ...limits,
    }

    await act(() => fakeBrowser.storage.session.set({ [sessionKeys.shownPaymentAddress]: told }))
    await settle()
  }

  it('shows and copies no payment address the wallet shows no longer, while the next is read', async () => {
    let asked = 0

    appState.value = walletState()

    const { held } = holdSyncs((request) => {
      if (request.operation !== 'wallet.receiveAddresses') return receiveAnswer('bcrt1qshown')

      asked += 1

      return asked === 1 ? receiveAnswer('bcrt1qshown') : 'hold'
    })

    watchShownAddress()
    await show(h(ReceiveScreen, {}))
    await settle()

    expect(shownAddress()).toBe('bcrt1qshown')

    await hearShown(1)

    expect(asked).toBe(2)
    expect(shownAddress()).toBeNull()
    expect(buttonNamed('Copy address')).toBeUndefined()

    await click(buttonNamed('Protected'))

    expect(shownAddress()).toBe('bcrt1pordinals')

    await click(buttonNamed('Bitcoin'))
    held
      .find(({ request }) => request.operation === 'wallet.receiveAddresses')
      ?.respond(receiveAnswer('bcrt1qmoved', { paymentIndex: 1 }))
    await settle()

    expect(shownAddress()).toBe('bcrt1qmoved')
    expect(buttonNamed('Copy address')).toBeDefined()
  })

  it('shows the payment address the wallet answers when word that it moved there never came', async () => {
    let asked = 0

    appState.value = walletState()
    holdSyncs((request) => {
      if (request.operation !== 'wallet.receiveAddresses') return receiveAnswer('bcrt1qshown')

      asked += 1

      return asked === 1
        ? receiveAnswer('bcrt1qshown')
        : receiveAnswer('bcrt1qmoved', { paymentIndex: 1 })
    })

    watchShownAddress()
    await show(h(ReceiveScreen, {}))
    await settle()
    await hearShown(0)
    await show(null)
    await show(h(ReceiveScreen, {}))
    await settle()

    expect(shownAddress()).toBe('bcrt1qmoved')
    expect(buttonNamed('Copy address')).toBeDefined()
  })

  it('keeps the shown address while New address is on its way, though word of the next comes first', async () => {
    appState.value = walletState()

    const { held } = holdSyncs((request) => {
      if (request.operation === 'wallet.newReceiveAddress') return 'hold'

      return receiveAnswer('bcrt1qshown')
    })

    watchShownAddress()
    await show(h(ReceiveScreen, {}))
    await settle()
    await hearShown(0)
    await click(buttonNamed('New address'))
    await hearShown(1)

    expect(shownAddress()).toBe('bcrt1qshown')

    held
      .find(({ request }) => request.operation === 'wallet.newReceiveAddress')
      ?.respond(receiveAnswer('bcrt1qmoved', { paymentIndex: 1 }))
    await settle()

    expect(shownAddress()).toBe('bcrt1qmoved')
  })

  it('shows the address New address gave out though a sync landed while the wallet was asked', async () => {
    let issued = false

    appState.value = walletState()

    const { held } = holdSyncs((request) => {
      if (request.operation === 'wallet.newReceiveAddress') return 'hold'

      return receiveAnswer(issued ? 'bcrt1qissued' : 'bcrt1qshown')
    })

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('New address'))
    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })

    expect(shownAddress()).toBe('bcrt1qshown')

    issued = true
    held
      .find(({ request }) => request.operation === 'wallet.newReceiveAddress')
      ?.respond(receiveAnswer('bcrt1qissued'))
    await settle()

    expect(shownAddress()).toBe('bcrt1qissued')

    await show(null)
    await show(h(ReceiveScreen, {}))

    expect(shownAddress()).not.toBe('bcrt1qshown')

    await settle()

    expect(shownAddress()).toBe('bcrt1qissued')
  })

  it('says why a new address was refused though a sync landed while the wallet was asked', async () => {
    appState.value = walletState()

    const { held } = holdSyncs((request) =>
      request.operation === 'wallet.newReceiveAddress' ? 'hold' : receiveAnswer('bcrt1qshown'),
    )

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('New address'))
    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })

    held
      .find(({ request }) => request.operation === 'wallet.newReceiveAddress')
      ?.respond({ ok: false, error: gapRefusal })
    await settle()

    expect(screen().querySelector('[role="alert"]')?.textContent).toBe(gapRefusal)
  })

  it('tells Home of a new primary address though a sync landed while the wallet was asked', async () => {
    const listed = [
      { index: 0, address: 'bcrt1pordinals0', removable: false },
      { index: 4, address: 'bcrt1pordinals4', removable: true },
    ]

    appState.value = walletState()

    const { requests, held } = holdSyncs((request) => {
      if (request.operation === 'wallet.chooseOrdinalsAddress') return 'hold'
      if (request.operation === 'app.state') return { ok: true, result: appState.value }

      return receiveAnswer('bcrt1qshown', { ordinalsAddresses: listed })
    })

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Protected'))
    await click(place())
    await click(option(2, 'Make primary'))

    const synced = syncedMinutesLater(1)

    await fakeBrowser.storage.session.set({ [sessionKeys.snapshot('first', 'regtest')]: synced })
    await finishSync(held, { ok: true, result: synced })

    held
      .find(({ request }) => request.operation === 'wallet.chooseOrdinalsAddress')
      ?.respond(
        receiveAnswer('bcrt1qshown', {
          ordinals: 'bcrt1pordinals4',
          ordinalsIndex: 4,
          ordinalsAddresses: listed,
        }),
      )
    await settle()

    expect(requestsFor(requests, 'app.state')).toBe(1)
    expect(rows().map((row) => row.textContent?.includes('Primary'))).toEqual([false, true])
  })

  it('shows a key wallet its one address', async () => {
    appState.value = {
      ...walletState(),
      wallets: [
        {
          id: 'first',
          name: 'first',
          kind: 'private-key',
          layout: 'single-address',
          parentWalletId: null,
          backupStep: null,
        },
      ],
    }

    const { held } = holdSyncs(() =>
      receiveAnswer('bcrt1qsingle', {
        ordinals: 'bcrt1qsingle',
        ordinalsChain: false,
        paymentAddresses: [],
      }),
    )

    await show(h(ReceiveScreen, {}))
    await settle()
    await finishSync(held, { ok: true, result: syncedMinutesLater(1) })

    expect(shownAddress()).toBe('bcrt1qsingle')
    expect(screen().textContent).toContain('One address for bitcoin and inscriptions')
    expect(screen().querySelector('[role="tablist"]')).toBeNull()
    expect(place()).toBeUndefined()
    expect(paymentPlace()).toBeUndefined()
    expect(buttonNamed('New address')).toBeUndefined()
  })
})

describe('Receive screen with a real background', () => {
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

  afterEach(async () => {
    await show(null)
    vi.unstubAllGlobals()
  })

  it('shows the address from its opening read, and moves on when its sync finds it paid', async () => {
    await show(h(ReceiveScreen, {}))
    await settle()

    expect(shownAddress()).toBe(await paymentAddress('receive', 0))

    await show(null)
    chain.fund(await paymentAddress('receive', 0), 25_000n)

    const ordRequest = chain.hold('/outputs')

    resetSyncTracking()
    await refreshAppState()
    await show(h(ReceiveScreen, {}))
    await ordRequest.held
    await settle()

    expect(shownAddress()).toBe(await paymentAddress('receive', 0))

    ordRequest.release()
    await settle()

    expect(shownAddress()).toBe(await paymentAddress('receive', 1))
  })

  // A portal's cosign check reads a wallet's coins without a sync, so no snapshot follows it.
  async function readCoinsWithoutSync(): Promise<void> {
    await readWalletCoins(await requireActiveWallet(), 'regtest')
    await settle()
  }

  it('shows the address another window gave out while it is open', async () => {
    const next = await paymentAddress('receive', 1)

    watchShownAddress()
    await show(h(ReceiveScreen, {}))
    await settle()
    await newReceiveAddress()
    await settle()
    await settle()

    expect(shownAddress()).toBe(next)
  })

  it('moves to the next address once a read that is no sync finds the shown one paid', async () => {
    const paid = await paymentAddress('receive', 0)
    const next = await paymentAddress('receive', 1)

    watchShownAddress()
    await show(h(ReceiveScreen, {}))
    await settle()

    expect(shownAddress()).toBe(paid)

    chain.fund(paid, 25_000n)
    await readCoinsWithoutSync()
    await settle()

    expect(shownAddress()).toBe(next)
  })

  it('lists the address it gave out under the one a sync found paid, with what that one holds', async () => {
    const first = await paymentAddress('receive', 0)
    const second = await paymentAddress('receive', 1)

    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('New address'))
    await settle()

    expect(shownAddress()).toBe(second)

    chain.fund(first, 25_000n)
    await act(() => syncWallet())
    await settle()
    await click(paymentPlace())

    expect(paymentRows().map((row) => row.textContent)).toEqual([
      `Address 1${shortenAddress(first)}1 coin0.00025`,
      `Address 2${shortenAddress(second)}FreshUnusedShown on Receive`,
    ])
  })

  it('keeps reserved marketplace payouts out of the copy and QR flows when the gap fills', async () => {
    await currentReceiveAddresses() // Address 1 was issued for an ordinary payment.
    const wallet = {
      record: await requireActiveWallet(),
      network: 'regtest' as const,
      lockedSince: () => false,
    }
    const origin = 'https://market.example'
    const seller = await ordinalsAddress()
    await connectSite(wallet, origin, seller)
    for (const count of [gapLimit - 2, 1]) {
      const payouts = await previewDestinations(wallet, origin, 'payout', count)
      const coins = payouts.map(() => chain.fund(seller, 1_000n))
      await commitDestinations(wallet, origin, seller, payouts, coins)
      // Publishing the transfers spends the listed coins before their payouts arrive.
      for (const point of coins) chain.spend(point)
    }

    watchShownAddress()
    await show(h(ReceiveScreen, {}))
    await settle()
    expect(shownAddress()).toBeNull()
    expect(copyMarks()).toEqual(['Copy address 1'])
    const firstPayout = paymentRows()[1]
    expect(firstPayout?.textContent).toContain('Reserved for payout')
    await click(firstPayout)
    expect(shownAddress()).toBe(await paymentAddress('receive', 1))
    expect(buttonNamed('Copy address')).toBeUndefined()
    expect(screen().querySelector('[aria-label^="QR code for "]')).toBeNull()

    await click(paymentPlace())
    await click(paymentRows()[0])
    const ordinary = await paymentAddress('receive', 0)
    const qr = () => screen().querySelector(`[aria-label="QR code for ${ordinary}"]`)
    expect(qr()).not.toBeNull()
    await act(() =>
      reserveLocalPayouts(
        wallet.network,
        [{ address: ordinary }],
        wallet.lockedSince,
        'market-payout',
      ),
    )
    await settle()
    expect(qr()).toBeNull()
    expect(buttonNamed('Copy address')).toBeUndefined()
    await click(paymentPlace())
    expect(copyMarks()).toEqual([])
    expect(screen().textContent).toContain('No Bitcoin address is available.')
  })

  it('adds a protected address, makes it the primary, and removes it again', async () => {
    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Protected'))

    expect(shownAddress()).toBe(await ordinalsAddress(0))
    expect(place()?.textContent).toBe('Address 1 of 1')

    await click(place())
    await click(buttonNamed('New address'))
    await settle()

    expect(shownAddress()).toBe(await ordinalsAddress(1))
    expect(place()?.textContent).toBe('Address 2 of 2')
    expect(appState.value?.primaryOrdinalsAddress).toBe(await ordinalsAddress(0))

    await click(place())
    await click(option(2, 'Make primary'))
    await settle()

    expect(rows()[1]?.textContent).toBe(
      `Address 2${shortenAddress(await ordinalsAddress(1))}PrimaryEmptyShown on Receive`,
    )
    expect(appState.value?.primaryOrdinalsAddress).toBe(await ordinalsAddress(1))
    expect(option(1, 'RemoveThe first address stays')?.disabled).toBe(true)

    await click(option(2, 'Remove'))
    await settle()

    expect(rows()).toHaveLength(1)
    expect(appState.value?.primaryOrdinalsAddress).toBe(await ordinalsAddress(0))

    await click(buttonLabelled('Back'))

    expect(shownAddress()).toBe(await ordinalsAddress(0))
    expect(place()?.textContent).toBe('Address 1 of 1')
  })

  it('keeps an added protected address once a sync finds it paid', async () => {
    await show(h(ReceiveScreen, {}))
    await settle()
    await click(buttonNamed('Protected'))
    await click(place())
    await click(buttonNamed('New address'))
    await settle()
    await click(place())

    expect(option(2, 'Remove')?.disabled).toBe(false)

    chain.fund(await ordinalsAddress(1), 10_000n)
    await act(() => syncWallet())
    await settle()

    expect(rows()[1]?.textContent).toBe(
      `Address 2${shortenAddress(await ordinalsAddress(1))}1 coinShown on Receive`,
    )
    expect(option(2, 'RemoveAlready used')?.disabled).toBe(true)

    await click(buttonLabelled('Back'))

    expect(shownAddress()).toBe(await ordinalsAddress(1))
    expect(place()?.textContent).toBe('Address 2 of 2')
  })

  it('hides the address while Esplora is down and shows it again once Esplora is back', async () => {
    await show(h(ReceiveScreen, {}))
    await settle()
    chain.setEsploraDown(true)
    await act(() => syncWallet())
    await settle()

    expect(shownAddress()).toBeNull()
    expect(screen().textContent).toContain(esploraUnreachableMessage)

    chain.setEsploraDown(false)
    await click(buttonNamed('Try again'))
    await settle()

    expect(shownAddress()).toBe(await paymentAddress('receive', 0))
  })
})
