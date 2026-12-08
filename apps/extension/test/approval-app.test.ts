import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { sessionKeys } from '../src/shared/storage-keys'
import type { RemoteAppState } from '../src/shared/wallet-types'
import { startPage } from '../src/ui/page-start'
import { ApprovalApp } from '../src/ui/pages/approve/approval-app'
import { askForApprovalView, cancelAskedApprovalView } from '../src/ui/pages/approve/early-view'
import { appState } from '../src/ui/stores/app'
import { cancelAskedAppState } from '../src/ui/stores/early-state'
import {
  buttonNamed,
  menuItemNamed,
  remoteWalletState,
  screen,
  serve,
  settle,
  show,
  showBeforeAFrame,
  walletSnapshot,
} from './popup-render'

function lockedState(): RemoteAppState {
  const state = remoteWalletState()

  return { ...state, vault: { ...state.vault, unlocked: false }, wallets: [], activeWalletId: null }
}

beforeEach(() => {
  fakeBrowser.reset()
  vi.spyOn(fakeBrowser.runtime, 'connect').mockReturnValue({
    postMessage() {},
    onDisconnect: { addListener() {} },
  } as never)
})

afterEach(async () => {
  vi.useRealTimers()
  cancelAskedApprovalView()
  cancelAskedAppState()
  await show(null)
})

describe('an approval window loading its view', () => {
  it('says Saffron is reading, reads no session snapshot, and can reject', async () => {
    const state = remoteWalletState()

    await fakeBrowser.storage.session.set({
      [sessionKeys.snapshot('first', 'regtest')]: walletSnapshot(),
    })

    const reads = vi.spyOn(fakeBrowser.storage.session, 'get')
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }
      if (request.operation === 'approval.reject') return { ok: true, result: null }

      return 'hold'
    })

    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()

    expect(reads).not.toHaveBeenCalled()
    expect(appState.value?.snapshot).toBeNull()

    expect(screen().textContent).toContain('Saffron is reading the wallet for this request.')
    expect(screen().querySelector('[data-testid="approval-origin"]')?.textContent).toBe(
      'https://site.example',
    )

    const reject = [...screen().querySelectorAll('button')].find(
      (button) => button.textContent === 'Reject',
    )

    reject?.click()
    await settle()

    expect(requests).toContainEqual(
      expect.objectContaining({
        operation: 'approval.reject',
        payload: { requestId: 'request', pauseSite: false },
      }),
    )
  })

  it('can reject and pause the site while loading', async () => {
    const state = remoteWalletState()
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }
      if (request.operation === 'approval.reject') return { ok: true, result: null }

      return 'hold'
    })

    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()

    menuItemNamed('More reject options', 'Reject, and pause this site for a minute')?.click()
    await settle()

    expect(requests).toContainEqual(
      expect.objectContaining({
        operation: 'approval.reject',
        payload: { requestId: 'request', pauseSite: true },
      }),
    )
  })

  it('pins the active wallet bar, Listing badge and skeleton cards for a listing hint', async () => {
    const state = remoteWalletState()
    serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }

      return 'hold'
    })

    appState.value = { ...state, snapshot: null }
    await show(
      h(ApprovalApp, {
        requestId: 'request',
        origin: 'https://ord.net',
        initialKind: 'market-package',
        initialHint: 'listing',
      }),
    )
    await settle()

    expect(screen().querySelector('[data-testid="approval-wallet"]')?.textContent).toBe('first')
    expect(screen().querySelector('h1')?.textContent).toBe('Reviewing listing')
    expect(screen().textContent).toContain('Listing')
    expect(screen().querySelector('[data-testid="approval-origin"]')?.textContent).toBe(
      'https://ord.net',
    )
    const loading = screen().querySelector('[data-testid="approval-loading"]')
    expect(loading).not.toBeNull()
    expect(loading?.getAttribute('role')).toBe('status')
    expect(loading?.hasAttribute('aria-busy')).toBe(false)
    expect(
      [...(loading?.querySelectorAll('[data-loading-section]') ?? [])].map((node) =>
        node.getAttribute('data-loading-section'),
      ),
    ).toEqual(['payout', 'asset'])
    expect(buttonNamed('Sign listing')).toBeUndefined()
  })

  it.each([
    ['listing', ['asset', 'payout']],
    ['listing-batch', ['summary', 'asset', 'payout']],
  ] as const)('matches the direct PSBT review section order for %s', async (hint, sections) => {
    const state = remoteWalletState()
    serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }
      return 'hold'
    })

    appState.value = { ...state, snapshot: null }
    await show(
      h(ApprovalApp, {
        requestId: 'request-psbt',
        origin: 'https://ord.net',
        initialKind: 'sign-psbt',
        initialHint: hint,
      }),
    )
    await settle()
    expect(
      [...screen().querySelectorAll('[data-testid="approval-loading"] [data-loading-section]')].map(
        (node) => node.getAttribute('data-loading-section'),
      ),
    ).toEqual(sections)
  })

  it('ignores a press held from loading and accepts the next stationary click on Sign listing', async () => {
    const listingView = {
      kind: 'market-package' as const,
      operation: 'listing' as const,
      warnings: [],
      origin: 'https://ord.net',
      network: 'regtest' as const,
      walletId: 'first',
      walletName: 'Main',
      assets: [
        {
          sellingWallet: null,
          outpoint: `${'ab'.repeat(32)}:0`,
          address: 'bcrt1pordinals',
          value: '546',
          inscriptions: [{ id: `${'ab'.repeat(32)}i0`, number: 42 }],
        },
      ],
      payouts: [{ address: 'bcrt1qpayout', value: '50000' }],
      outputs: [],
      walletsPastRestoreWindow: [],
      fee: '0',
      feeRate: 0,
      leaving: '0',
      problem: null,
    }

    const state = remoteWalletState()
    const { held, requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }
      if (request.operation === 'approval.approve') return { ok: true, result: null }
      return 'hold'
    })

    appState.value = { ...state, snapshot: null }
    await show(
      h(ApprovalApp, {
        requestId: 'request',
        origin: 'https://ord.net',
        initialKind: 'market-package',
        initialHint: 'listing',
      }),
    )
    await vi.dynamicImportSettled()
    await settle()

    // Press while the review is still loading. Freeze the clock for the entire transition.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    expect(buttonNamed('Sign listing')).toBeUndefined()
    const pointer = { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 }
    await act(async () => {
      const shell = screen().querySelector('[data-testid="approval-loading"]')
      if (!shell) throw new Error('Missing listing placeholder')
      shell.dispatchEvent(
        Object.assign(new window.Event('pointerdown', { bubbles: true }), pointer),
      )
      held
        .find(({ request }) => request.operation === 'approval.view')
        ?.respond({
          ok: true,
          result: listingView,
        })
      await vi.advanceTimersByTimeAsync(0)
    })

    const sign = buttonNamed('Sign listing')
    if (!sign) throw new Error('Missing Sign listing button')
    expect(sign.hasAttribute('disabled')).toBe(false)
    expect(sign.getAttribute('aria-disabled')).not.toBe('true')
    await act(() => {
      sign.dispatchEvent(Object.assign(new window.Event('pointerup'), pointer))
      sign.dispatchEvent(Object.assign(new window.Event('click'), pointer, { detail: 1 }))
    })
    expect(requests.filter(({ operation }) => operation === 'approval.approve')).toHaveLength(0)

    await act(async () => {
      sign.dispatchEvent(Object.assign(new window.Event('pointerdown'), pointer))
      sign.dispatchEvent(Object.assign(new window.Event('pointerup'), pointer))
      sign.dispatchEvent(Object.assign(new window.Event('click'), pointer, { detail: 1 }))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(requests.filter(({ operation }) => operation === 'approval.approve')).toHaveLength(1)
  })
})

describe('a locked approval window', () => {
  it('offers no reset, since a site opened it', async () => {
    serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: lockedState() }

      return 'hold'
    })

    appState.value = { ...lockedState(), snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()

    const buttons = [...screen().querySelectorAll('button')].map((button) => button.textContent)

    expect(buttons).toContain('Unlock')
    expect(screen().textContent).not.toContain('Forgot your password?')
    expect(screen().querySelector('dialog')).toBeNull()
  })

  it('asks to unlock again when Saffron locks while the view loads', async () => {
    let state = remoteWalletState()
    const { held } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }

      return 'hold'
    })

    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()

    const load = held.find(({ request }) => request.operation === 'approval.view')

    state = lockedState()
    load?.respond({ ok: false, error: 'Saffron is locked', code: 'locked' })
    await settle()

    expect(screen().textContent).toContain('Welcome back')
  })

  it('loads its view once Saffron unlocks from another window without reading a snapshot', async () => {
    let state = lockedState()

    await fakeBrowser.storage.session.set({
      [sessionKeys.snapshot('first', 'regtest')]: walletSnapshot(),
    })

    const reads = vi.spyOn(fakeBrowser.storage.session, 'get')
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }

      return 'hold'
    })

    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()
    expect(requests.some(({ operation }) => operation === 'approval.view')).toBe(false)

    state = remoteWalletState()
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    await settle()

    expect(requests.some(({ operation }) => operation === 'approval.view')).toBe(true)
    expect(reads).not.toHaveBeenCalled()
  })
})

describe('prefetched approval views', () => {
  const connectView = {
    kind: 'connect' as const,
    origin: 'https://site.example',
    network: 'regtest' as const,
    walletId: 'first',
    walletName: 'Main',
    account: 'bcrt1qaccount',
    problem: null,
  }

  it('replaces an already shown view after a lock and unlock', async () => {
    let state = remoteWalletState()
    let view = connectView
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }
      if (request.operation === 'approval.view') return { ok: true, result: view }
      return 'hold'
    })
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: connectView.origin }))
    await vi.dynamicImportSettled()
    await settle()
    expect(buttonNamed('Connect')).toBeDefined()

    state = lockedState()
    await fakeBrowser.storage.session.remove(sessionKeys.dataKey)
    await settle()
    expect(buttonNamed('Connect')).toBeUndefined()
    expect(screen().textContent).toContain('Welcome back')

    view = { ...connectView, account: 'bcrt1qnextaccount' }
    state = remoteWalletState()
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'next-key' })
    await settle()
    expect(screen().querySelector('[data-testid="approval-account"]')?.textContent).toBe(
      view.account,
    )
    expect(requests.filter(({ operation }) => operation === 'approval.view')).toHaveLength(2)
  })

  it('reuses a view asked for before mount without calling approval.view twice', async () => {
    const state = remoteWalletState()
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }
      if (request.operation === 'approval.view') return { ok: true, result: connectView }

      return 'hold'
    })

    askForApprovalView('request')
    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()

    expect(requests.filter(({ operation }) => operation === 'approval.view')).toHaveLength(1)
    expect(screen().textContent).toContain('Address the site gets')
  })

  it('draws before a frame passes, from the state and view asked for as the window opened', async () => {
    serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: remoteWalletState() }
      if (request.operation === 'approval.view') return { ok: true, result: connectView }

      return 'hold'
    })

    appState.value = null
    startPage(false, false)
    askForApprovalView('request')
    await settle()

    vi.useFakeTimers()
    await showBeforeAFrame(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))

    expect(screen().textContent).toContain('Address the site gets')
  })

  it('rejects and pauses from a loaded view through the Reject menu', async () => {
    const state = remoteWalletState()
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }
      if (request.operation === 'approval.view') return { ok: true, result: connectView }
      if (request.operation === 'approval.reject') return { ok: true, result: null }

      return 'hold'
    })

    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()

    menuItemNamed('More reject options', 'Reject, and pause this site for a minute')?.click()
    await settle()

    expect(requests).toContainEqual(
      expect.objectContaining({
        operation: 'approval.reject',
        payload: { requestId: 'request', pauseSite: true },
      }),
    )
  })

  it('discards a prefetched view when Saffron opens locked and reloads after unlock', async () => {
    let state = lockedState()
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }
      if (request.operation === 'approval.view') {
        return state.vault.unlocked
          ? { ok: true, result: connectView }
          : { ok: false, error: 'Saffron is locked', code: 'locked' }
      }

      return 'hold'
    })

    askForApprovalView('request')
    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()

    expect(screen().textContent).toContain('Welcome back')
    expect(requests.filter(({ operation }) => operation === 'approval.view')).toHaveLength(1)

    state = remoteWalletState()
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    await settle()

    expect(requests.filter(({ operation }) => operation === 'approval.view')).toHaveLength(2)
    expect(screen().textContent).toContain('Address the site gets')
  })

  it('drops an in-flight prefetched view when Saffron locks without issuing another approval.view', async () => {
    let state = remoteWalletState()
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    const { requests, held } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }

      return 'hold'
    })

    askForApprovalView('request')
    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()

    expect(requests.filter(({ operation }) => operation === 'approval.view')).toHaveLength(1)

    state = lockedState()
    await fakeBrowser.storage.session.remove(sessionKeys.dataKey)
    await settle()

    held
      .find(({ request }) => request.operation === 'approval.view')
      ?.respond({
        ok: true,
        result: connectView,
      })
    await settle()

    expect(requests.filter(({ operation }) => operation === 'approval.view')).toHaveLength(1)
    expect(screen().textContent).toContain('Welcome back')
  })

  it('reloads a prefetched view if Saffron locked and unlocked before the approval UI mounted', async () => {
    const state = remoteWalletState()
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'key' })
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }
      if (request.operation === 'approval.view') return { ok: true, result: connectView }

      return 'hold'
    })

    askForApprovalView('request')
    await fakeBrowser.storage.session.remove(sessionKeys.dataKey)
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'next-key' })

    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()

    expect(requests.filter(({ operation }) => operation === 'approval.view')).toHaveLength(2)
    expect(screen().textContent).toContain('Address the site gets')
  })

  it('refreshes app state to locked if a prefetched view rejects with locked', async () => {
    let state = remoteWalletState()
    const { held } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }

      return 'hold'
    })

    askForApprovalView('request')
    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await settle()

    state = lockedState()
    held
      .find(({ request }) => request.operation === 'approval.view')
      ?.respond({
        ok: false,
        error: 'Saffron is locked',
        code: 'locked',
      })
    await settle()

    expect(screen().textContent).toContain('Welcome back')
  })

  it('preloads the screen chunk from initialKind while approval.view is still in flight', async () => {
    const state = remoteWalletState()
    const messageView = {
      kind: 'sign-message' as const,
      origin: 'https://site.example',
      network: 'regtest' as const,
      walletId: 'first',
      walletName: 'Main',
      address: 'bcrt1qaccount',
      ledger: null,
      problem: null,
      messages: [{ type: 'bip322-simple' as const, text: 'Hello Saffron' }],
    }
    const { held } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }

      return 'hold'
    })

    appState.value = { ...state, snapshot: null }
    await show(
      h(ApprovalApp, {
        requestId: 'request',
        origin: 'https://site.example',
        initialKind: 'sign-message',
      }),
    )
    await settle()
    expect(screen().textContent).toContain('Saffron is reading the wallet for this request.')
    // The chunk the window opened loading ends before the view, however slow the run.
    await vi.dynamicImportSettled()

    await act(async () => {
      held
        .find(({ request }) => request.operation === 'approval.view')
        ?.respond({ ok: true, result: messageView })
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(screen().textContent).toContain('Hello Saffron')
  })

  it('forwards risksAccepted when approving a high-risk PSBT through ApprovalApp', async () => {
    const state = remoteWalletState()
    const danger = 'The payment for input 0 goes to someone else'
    const psbtView = {
      kind: 'sign-psbt' as const,
      origin: 'https://site.example',
      network: 'regtest' as const,
      walletId: 'first',
      walletName: 'Main',
      layout: 'lanes' as const,
      broadcasts: false,
      ledger: null,
      problem: null,
      psbts: [
        {
          txid: 'cd'.repeat(32),
          commitment: 'listing' as const,
          sharesInput: false,
          inputs: [],
          outputs: [],
          listings: [
            {
              outpoint: `${'ab'.repeat(32)}:0`,
              value: '10000',
              inscriptions: [],
              inscriptionCount: 0,
              payment: { address: 'bcrt1qbuyer', value: '546', own: null },
            },
          ],
          fee: null,
          feeRate: null,
          leaving: null,
          atRiskInscriptions: [],
          leavingInscriptions: [],
          possibleParents: [],
          unprotectedInscriptions: [],
          ownNotices: [danger],
          dangerNotices: [danger],
          otherNotices: [],
        },
      ],
    }
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: state }
      if (request.operation === 'approval.view') return { ok: true, result: psbtView }
      if (request.operation === 'approval.approve') return { ok: true, result: null }

      return 'hold'
    })

    appState.value = { ...state, snapshot: null }
    await show(h(ApprovalApp, { requestId: 'request', origin: 'https://site.example' }))
    await vi.dynamicImportSettled()
    await settle()

    const checkbox = screen().querySelector('input[type="checkbox"]') as HTMLInputElement | null
    if (!checkbox) throw new Error('No risk acknowledgement checkbox')

    await act(() => {
      checkbox.checked = true
      checkbox.dispatchEvent(new window.Event('change'))
    })
    await act(() => {
      buttonNamed('Sign')?.dispatchEvent(new window.Event('click', { bubbles: true }))
    })
    await settle()

    expect(requests).toContainEqual(
      expect.objectContaining({
        operation: 'approval.approve',
        payload: expect.objectContaining({ requestId: 'request', risksAccepted: true }),
      }),
    )
  })
})
