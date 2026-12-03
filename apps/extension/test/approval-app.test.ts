import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { sessionKeys } from '../src/shared/storage-keys'
import type { RemoteAppState } from '../src/shared/wallet-types'
import { ApprovalApp } from '../src/ui/pages/approve/approval-app'
import { appState } from '../src/ui/stores/app'
import { remoteWalletState, screen, serve, settle, show, walletSnapshot } from './popup-render'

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
