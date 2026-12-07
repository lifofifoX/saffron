import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { endSession, signInFirstMessage, startSession } from '../src/account/session'
import { createWallet } from '../src/events/create-wallet'
import { showWallet } from '../src/ui/navigation'
import { CreatePage } from '../src/ui/pages/create-page'
import { addressSession, saffronSession } from './session-fixture'

vi.mock('@saffron/chain', async (original) => ({
  ...(await original<typeof import('@saffron/chain')>()),
  createEsploraClient: () => ({ tip: async () => ({ height: 100, medianTime: 0 }) }),
}))
vi.mock('../src/events/create-wallet', () => ({ createWallet: vi.fn() }))
vi.mock('../src/ui/components/policy-preview', () => ({
  PolicyPreview: () => null,
  PolicyProblem: () => null,
  usePolicyPreview: () => ({ current: true, shown: { kind: 'ready' }, retry: () => {} }),
}))
vi.mock('../src/ui/navigation', async (original) => ({
  ...(await original<typeof import('../src/ui/navigation')>()),
  showWallet: vi.fn(),
}))

const { window, document } = parseHTML('<!doctype html><html><body><main></main></body></html>')

Object.assign(globalThis, { window, document })

const main = document.querySelector('main') as unknown as Element

describe('the page that creates a wallet', () => {
  afterEach(async () => {
    endSession(saffronSession)
    endSession(addressSession)
    await act(() => {
      render(null, main)
    })
  })

  it('creates the wallet as the account that asked, and shows it to nobody once another signed in', async () => {
    let finishCreating = () => {}

    vi.mocked(createWallet).mockReturnValue(
      new Promise((resolve) => {
        finishCreating = resolve
      }),
    )
    startSession(saffronSession)
    await act(async () => {
      render(h(CreatePage, {}), main)
    })
    // Create waits for the chain's tip, which names the block the wallet is made at.
    await vi.waitFor(() => expect(main.textContent).toContain('Block 100'))
    await act(async () => {
      main
        .querySelector('form')
        ?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(vi.mocked(createWallet).mock.calls).toEqual([
      [
        expect.any(String),
        saffronSession,
        [expect.objectContaining({ kind: 'setup', createdAtHeight: 100 })],
      ],
    ])

    endSession(saffronSession)
    startSession(addressSession)
    await act(async () => {
      finishCreating()
    })

    await vi.waitFor(() => expect(main.textContent).toContain(signInFirstMessage))
    expect(showWallet).not.toHaveBeenCalled()
  })
})
