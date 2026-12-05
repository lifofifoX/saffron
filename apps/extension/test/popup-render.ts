import type { FeeOptions } from '@saffron/chain'
import { parseHTML } from 'linkedom'
import { type ComponentChild, render } from 'preact'
import { act } from 'preact/test-utils'
import { vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import {
  lockedOperations,
  type OperationRequest,
  type OperationResponse,
} from '../src/messaging/operations'
import type {
  AppState,
  ReceiveAddresses,
  RemoteAppState,
  SnapshotInscription,
  SnapshotUtxo,
  WalletSnapshot,
} from '../src/shared/wallet-types'
import { appState } from '../src/ui/stores/app'

export type HeldRequest = {
  request: OperationRequest
  respond: (response: OperationResponse) => void
}

type Backend = (request: OperationRequest) => OperationResponse | 'hold'

const { window, document } = parseHTML('<!doctype html><html><body><main></main></body></html>')

// linkedom does not implement text selection for the inline editors.
window.HTMLInputElement.prototype.select ??= () => undefined

// linkedom lays nothing out, so every element fits what it shows, scrolled to its top, and
// resizes only when a test says so.
Object.defineProperties(window.HTMLElement.prototype, {
  scrollHeight: { value: 0, writable: true, configurable: true },
  clientHeight: { value: 0, writable: true, configurable: true },
  scrollTop: { value: 0, writable: true, configurable: true },
})

// linkedom has no dialog API, so every dialog gets a stand-in for showModal and close: a sheet
// that is open as it mounts opens before a test could give it one.
Object.assign(window.HTMLElement.prototype, {
  showModal(this: { open: boolean }) {
    this.open = true
  },
  close(this: { open: boolean }) {
    this.open = false
  },
})

// linkedom's window has no close, so it gets one a test can watch.
Object.assign(window, { close: () => undefined })

const resizeWatchers = new Set<() => void>()

class TestResizeObserver {
  readonly #resized: () => void

  constructor(resized: () => void) {
    this.#resized = resized
  }

  observe(): void {
    resizeWatchers.add(this.#resized)
  }

  unobserve(): void {}

  disconnect(): void {
    resizeWatchers.delete(this.#resized)
  }
}

const viewWatchers = new Map<Element, () => void>()
let belowTheFold = false

// linkedom lays nothing out, so whatever is watched is in view at once, unless a test mounts it
// below the fold and scrolls to it later.
class TestIntersectionObserver {
  readonly #seen: IntersectionObserverCallback
  readonly #watched = new Set<Element>()

  constructor(seen: IntersectionObserverCallback) {
    this.#seen = seen
  }

  observe(target: Element): void {
    const enter = () =>
      this.#seen(
        [{ target, isIntersecting: true } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      )

    if (belowTheFold) {
      this.#watched.add(target)
      viewWatchers.set(target, enter)

      return
    }

    enter()
  }

  unobserve(target: Element): void {
    this.#watched.delete(target)
    viewWatchers.delete(target)
  }

  disconnect(): void {
    for (const target of this.#watched) viewWatchers.delete(target)

    this.#watched.clear()
  }
}

// Node draws no frames, so one comes every 16 ms of the timers' clock, faked or not.
export const frameMilliseconds = 16

// Node has no idle callbacks, so what a page leaves for when it is idle waits until a test says it
// is.
const idleWork = new Map<number, () => void>()
let idleRequests = 0

Object.assign(globalThis, {
  window,
  document,
  ResizeObserver: TestResizeObserver,
  IntersectionObserver: TestIntersectionObserver,
  requestAnimationFrame: (draw: FrameRequestCallback) =>
    setTimeout(() => draw(performance.now()), frameMilliseconds),
  cancelAnimationFrame: (frame: ReturnType<typeof setTimeout>) => clearTimeout(frame),
  requestIdleCallback: (work: () => void) => {
    idleRequests += 1
    idleWork.set(idleRequests, work)

    return idleRequests
  },
  cancelIdleCallback: (request: number) => {
    idleWork.delete(request)
  },
})

// The page has nothing else to do, so it does what it left for then.
export async function idle(): Promise<void> {
  await act(async () => {
    const waiting = [...idleWork.values()]

    idleWork.clear()

    for (const work of waiting) work()
  })
}

// The window stays where it opened, at one size, until a test moves it.
Object.assign(window, { screenX: 900, screenY: 100, outerWidth: 380, outerHeight: 640 })

// A resize as the browser hands it to whatever watches, without the frame after it.
export async function handResize(): Promise<void> {
  await act(() => {
    for (const watcher of resizeWatchers) watcher()
  })
}

// A resize, and the frame after it, on the timers' clock, faked or not.
export async function resized(): Promise<void> {
  await handResize()
  await act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(frameMilliseconds)
    else await new Promise((resolve) => setTimeout(resolve, frameMilliseconds))
  })
}

// What mounts from now on is below the fold, or in view again.
export function mountBelowTheFold(below = true): void {
  belowTheFold = below
}

// Scrolls until the element, and whatever it holds, is near what the page shows.
export async function scrollNear(element: Element): Promise<void> {
  await act(() => {
    for (const [target, enter] of [...viewWatchers]) {
      if (element.contains(target)) enter()
    }
  })
}

export function remoteWalletState(overrides: Partial<RemoteAppState> = {}): RemoteAppState {
  const { snapshot: _, ...remote } = walletState()

  return { ...remote, ...overrides }
}

export function walletState(snapshot: Partial<WalletSnapshot> = {}): AppState {
  return {
    vault: { exists: true, unlocked: true, hasPassword: true, passkeys: [] },
    settings: {
      network: 'regtest',
      autoLockMinutes: 15,
      toolbarOpens: 'popup',
      endpoints: {},
      trustedPortals: [],
      defaultPortal: null,
      collections: true,
      inscriptionAddresses: 'primary',
    },
    wallets: [
      {
        id: 'first',
        name: 'first',
        kind: 'mnemonic',
        layout: 'lanes',
        parentWalletId: null,
        backupStep: null,
      },
    ],
    activeWalletId: 'first',
    snapshot: walletSnapshot(snapshot),
    coinLabels: {},
    stalledInscriptions: [],
    primaryOrdinalsAddress: 'bcrt1pordinals',
    addressBook: [],
  }
}

export function walletSnapshot(overrides: Partial<WalletSnapshot> = {}): WalletSnapshot {
  return {
    walletId: 'first',
    network: 'regtest',
    syncedAt: 1,
    tipHeight: 100,
    tipMedianTime: 1_700_000_000,
    balances: { total: '0', available: '0', pending: '0', protected: '0' },
    utxos: [],
    inscriptions: [],
    activity: [],
    moreActivity: false,
    refresh: null,
    collections: null,
    miniscriptPolicy: null,
    ...overrides,
  }
}

export function snapshotUtxo(overrides: Partial<SnapshotUtxo> = {}): SnapshotUtxo {
  return {
    outpoint: `${'a'.repeat(64)}:0`,
    value: '10000',
    address: 'bcrt1qpayment',
    role: 'receive',
    confirmations: 1,
    pending: false,
    inscriptionCount: 0,
    strayBitcoin: false,
    plain: true,
    protectionReasons: [],
    opensIn: null,
    openingDue: false,
    ...overrides,
  }
}

export function snapshotInscription(
  overrides: Partial<SnapshotInscription> = {},
): SnapshotInscription {
  return {
    id: 'inscription',
    number: 1,
    contentType: 'text/plain',
    outpoint: `${'a'.repeat(64)}:0`,
    postage: '10000',
    address: 'bcrt1pordinals',
    protected: true,
    contentUrl: 'http://ord/content/inscription',
    previewUrl: 'http://ord/preview/inscription',
    parents: [],
    ...overrides,
  }
}

// What Receive is told of a seed's wallet with one protected address. Its payment addresses are
// the one Receive shows and, before it, ones that have been paid.
export function receiveAddresses(overrides: Partial<ReceiveAddresses> = {}): ReceiveAddresses {
  const answer = {
    ordinals: 'bcrt1pordinals',
    ordinalsIndex: 0,
    ordinalsAddresses: [{ index: 0, address: 'bcrt1pordinals', removable: false }],
    ordinalsChain: true,
    payment: 'bcrt1qpayment',
    paymentIndex: 0,
    ...overrides,
  }

  return {
    paymentAddresses: Array.from(
      { length: answer.payment === null ? answer.paymentIndex : answer.paymentIndex + 1 },
      (_, index) =>
        index === answer.paymentIndex && answer.payment !== null
          ? { index, address: answer.payment, used: false }
          : { index, address: `bcrt1qearlier${index}`, used: true },
    ),
    ...answer,
  }
}

export const feeOptions: FeeOptions = { slow: 1, normal: 2, fast: 3, estimated: true }

// A regtest address, which Send's first step takes for a recipient and moves on from.
export const regtestRecipient = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'

const lockedAnswer: OperationResponse = { ok: false, error: 'Saffron is locked', code: 'locked' }

// Answers each operation the popup sends, or holds it until the test responds. A page that shows
// Saffron locked, or with no vault, is answered as the service worker answers one: whatever isn't
// among `lockedOperations` is refused as locked, so a locked screen that sends one fails its test.
export function serve(backend: Backend): { requests: OperationRequest[]; held: HeldRequest[] } {
  const requests: OperationRequest[] = []
  const held: HeldRequest[] = []

  fakeBrowser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const request = message as OperationRequest
    const shown = appState.value
    const refused =
      shown !== null && !shown.vault.unlocked && !lockedOperations.has(request.operation)
    const response = refused ? lockedAnswer : backend(request)

    requests.push(request)

    if (response === 'hold') held.push({ request, respond: sendResponse })
    else sendResponse(response)

    return true
  })

  return { requests, held }
}

export function screen(): Element {
  const root = document.querySelector('main')

  if (!root) throw new Error('The test document has no root')

  return root
}

export async function show(view: ComponentChild): Promise<void> {
  await act(() => {
    render(view, screen())
  })
}

// Puts a view on the page and lets everything happen that waits for no frame, on faked timers:
// what a page does only once it has painted is still to come.
export async function showBeforeAFrame(view: ComponentChild): Promise<void> {
  render(view, screen())
  await vi.advanceTimersByTimeAsync(frameMilliseconds - 1)
}

export async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

// The skeleton that stands where content will be once the first sync ends, if shown.
export function syncingPlaceholder(): Element | null {
  return screen().querySelector('[data-testid="syncing-placeholder"]')
}

// Where an element sits in the window, counted in the order it reads.
export function positionOf(element: Element | null | undefined): number {
  if (!element) throw new Error('Not shown')

  return [...screen().querySelectorAll('*')].indexOf(element)
}

export function noticesIn(element: Element): Element[] {
  return [...element.querySelectorAll('[role="status"]')]
}

export function buttonNamed(name: string): Element | undefined {
  return [...screen().querySelectorAll('button')].find((button) => button.textContent === name)
}

// A button that says what it does in a label, as one that shows only an icon does.
export function buttonLabelled(label: string): HTMLButtonElement | undefined {
  return screen().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? undefined
}

// An option of the menu with this label. linkedom has no popover API, so the menu gets a stand-in
// for hidePopover; its items are always in the page.
export function menuItemNamed(menu: string, name: string): HTMLButtonElement | undefined {
  const element = screen().querySelector(`[role="menu"][aria-label="${menu}"]`)

  if (!element) return undefined

  Object.assign(element, { hidePopover() {} })

  return [...element.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (item) => item.textContent === name,
  )
}

// Opens or closes the menu with this label as the browser's popover would: linkedom has none, so
// the menu hears the toggle a real one sends.
export async function toggleMenu(menu: string, newState: 'open' | 'closed'): Promise<void> {
  const element = screen().querySelector(`[role="menu"][aria-label="${menu}"]`)

  if (!element) throw new Error(`No ${menu} menu`)

  await act(() => {
    element.dispatchEvent(Object.assign(new window.Event('toggle'), { newState }))
  })
}

export function requestsFor(requests: OperationRequest[], operation: string): number {
  return requests.filter((request) => request.operation === operation).length
}

export async function click(element: Element | undefined): Promise<void> {
  if (!element) throw new Error('Nothing to click')

  await act(() => {
    element.dispatchEvent(new window.Event('click', { bubbles: true }))
  })
}

// The elements focused while a test acts, in order: linkedom keeps no focus of its own.
export async function focusedDuring(action: () => Promise<void>): Promise<HTMLElement[]> {
  const focused: HTMLElement[] = []
  const { focus } = window.HTMLElement.prototype

  window.HTMLElement.prototype.focus = function (this: HTMLElement) {
    focused.push(this)
  }

  try {
    await action()
  } finally {
    window.HTMLElement.prototype.focus = focus
  }

  return focused
}

export function inputEvent(): Event {
  return new window.Event('input', { bubbles: true })
}

// The field under a label that starts with these words.
export function fieldLabelled(label: string): HTMLInputElement | undefined {
  return (
    [...screen().querySelectorAll('label')]
      .find((candidate) => candidate.textContent?.startsWith(label))
      ?.parentElement?.querySelector('input') ?? undefined
  )
}

export async function typeInto(field: HTMLInputElement | undefined, value: string): Promise<void> {
  if (!field) throw new Error('No field to type into')

  field.value = value
  await act(() => {
    field.dispatchEvent(inputEvent())
  })
}

// Fill the recipient when this form has one (Refresh, for example, has none).
export async function nameRecipient(): Promise<void> {
  const field = fieldLabelled('Recipient')

  if (field) await typeInto(field, regtestRecipient)
}

export function submitEvent(): Event {
  return new window.Event('submit', { bubbles: true, cancelable: true })
}

// linkedom has no dialog API, so the sheet gets a stand-in for showModal and close.
export function stubDialog(): void {
  const dialog = screen().querySelector('dialog')

  if (!dialog) throw new Error('The screen has no sheet')

  Object.assign(dialog, {
    open: false,
    showModal() {
      this.open = true
    },
    close() {
      this.open = false
    },
  })
}
