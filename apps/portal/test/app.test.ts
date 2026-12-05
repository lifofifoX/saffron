import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { currentSession } from '../src/account/session'
import { loadWalletList } from '../src/account/wallet-list'
import { startEngine } from '../src/engine/engine-client'
import { App } from '../src/ui/app'
import { saffronSession } from './session-fixture'

vi.mock('../src/engine/engine-client', () => ({ startEngine: vi.fn() }))
vi.mock('../src/account/wallet-list', async (original) => ({
  ...(await original<typeof import('../src/account/wallet-list')>()),
  loadWalletList: vi.fn(),
}))
vi.mock('../src/ui/pages/sign-in-page', () => ({ SignInPage: () => null }))

const { window, document } = parseHTML(
  '<!doctype html><html><body><div id="root"></div></body></html>',
)

Object.assign(globalThis, { window, document })

function root(): Element {
  const container = document.querySelector('#root')

  if (!container) throw new Error('The test document has no root')

  return container
}

describe('the portal app', () => {
  afterEach(async () => {
    await act(() => {
      currentSession.value = null
      render(null, root())
    })
  })

  // The first wallet page would otherwise wait for the engine to arrive and compile.
  it('starts the engine as a signed-in page shows, while the list is read, and not before sign-in', async () => {
    await act(() => {
      render(h(App, {}), root())
    })

    expect(startEngine).not.toHaveBeenCalled()

    await act(() => {
      currentSession.value = saffronSession
    })

    expect(startEngine).toHaveBeenCalledTimes(1)
    expect(loadWalletList).toHaveBeenCalledWith(saffronSession)
    expect(root().textContent).toContain('Loading your wallets…')
  })
})
