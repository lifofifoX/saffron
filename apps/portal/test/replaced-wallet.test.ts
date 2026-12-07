import type { WalletBackup } from '@saffron/miniscript'
import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endSession, signInFirstMessage, startSession } from '../src/account/session'
import { keepBackup, keptWallet, rememberWallet } from '../src/account/wallet-list'
import { newWalletSecret } from '../src/events/wallet-keys'
import { setUpAtNewLink } from '../src/setup/restore'
import { showWallet } from '../src/ui/navigation'
import { ReplacedWallet } from '../src/ui/wallet/replaced-wallet'
import { addressSession, saffronSession } from './session-fixture'

vi.mock('../src/account/wallet-list', async (original) => ({
  ...(await original<typeof import('../src/account/wallet-list')>()),
  keepBackup: vi.fn(),
  keptWallet: vi.fn(),
  rememberWallet: vi.fn(),
}))
vi.mock('../src/setup/restore', () => ({ setUpAtNewLink: vi.fn() }))
vi.mock('../src/ui/navigation', async (original) => ({
  ...(await original<typeof import('../src/ui/navigation')>()),
  showWallet: vi.fn(),
}))

const { window, document } = parseHTML('<!doctype html><html><body><main></main></body></html>')

Object.assign(globalThis, { window, document })

const main = document.querySelector('main') as unknown as Element
const copy = { name: 'Family' } as WalletBackup

// The page of a link that opens another wallet than the one kept for it, with Set up clicked.
async function setUpAgain(secret: string): Promise<void> {
  await act(async () => {
    render(h(ReplacedWallet, { secret }), main)
  })

  const setUp = [...main.querySelectorAll('button')].find(
    (button) => button.textContent === 'Set Family up at a new link',
  )

  await act(async () => {
    setUp?.click()
  })
}

describe('the page of a link that opens another wallet', () => {
  beforeEach(() => {
    vi.mocked(keepBackup).mockReset()
    vi.mocked(setUpAtNewLink).mockReset()
    vi.mocked(showWallet).mockReset()
    vi.mocked(keptWallet).mockReturnValue(copy)
    vi.mocked(rememberWallet).mockResolvedValue()
    startSession(saffronSession)
  })

  afterEach(async () => {
    endSession(saffronSession)
    endSession(addressSession)
    await act(() => {
      render(null, main)
    })
  })

  it('sets nothing up for the account that signed in while the list took the copy', async () => {
    const secret = newWalletSecret()
    let finishKeeping = () => {}

    vi.mocked(keepBackup).mockReturnValue(
      new Promise((resolve) => {
        finishKeeping = resolve
      }),
    )
    await setUpAgain(secret)

    expect(vi.mocked(keepBackup).mock.calls).toEqual([[secret, copy, saffronSession.account]])

    endSession(saffronSession)
    startSession(addressSession)
    await act(async () => {
      finishKeeping()
    })

    await vi.waitFor(() => expect(main.textContent).toContain(signInFirstMessage))
    expect(setUpAtNewLink).not.toHaveBeenCalled()
  })

  it('shows the wallet to nobody when its account signed out while it was set up', async () => {
    let finishSettingUp: (link: string) => void = () => {}

    vi.mocked(keepBackup).mockResolvedValue()
    vi.mocked(setUpAtNewLink).mockReturnValue(
      new Promise((resolve) => {
        finishSettingUp = resolve
      }),
    )
    await setUpAgain(newWalletSecret())

    expect(vi.mocked(setUpAtNewLink).mock.calls).toEqual([
      [{ backup: copy, myKeys: [] }, saffronSession],
    ])

    endSession(saffronSession)
    await act(async () => {
      finishSettingUp(newWalletSecret())
    })

    await vi.waitFor(() => expect(main.textContent).toContain(signInFirstMessage))
    expect(showWallet).not.toHaveBeenCalled()
  })
})
