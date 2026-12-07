import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { endSession, signInFirstMessage, startSession } from '../src/account/session'
import { type OpenedBackup, openWithLedger } from '../src/setup/open-backup'
import { restoreWallet } from '../src/setup/restore'
import { OpenBackup } from '../src/ui/components/open-backup'
import { showWallet } from '../src/ui/navigation'
import { addressSession, saffronSession } from './session-fixture'

vi.mock('../src/setup/open-backup', () => ({ openWithKey: vi.fn(), openWithLedger: vi.fn() }))
vi.mock('../src/setup/restore', () => ({ restoreWallet: vi.fn() }))
vi.mock('../src/ui/navigation', async (original) => ({
  ...(await original<typeof import('../src/ui/navigation')>()),
  showWallet: vi.fn(),
}))

const { window, document } = parseHTML('<!doctype html><html><body><main></main></body></html>')

Object.assign(globalThis, { window, document })

const main = document.querySelector('main') as unknown as Element

describe('the form that opens a backup', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    vi.mocked(restoreWallet).mockReset()
    endSession(saffronSession)
    endSession(addressSession)
    await act(() => {
      render(null, main)
    })
  })

  it('sets nothing up for the account that signed in while a Ledger was read', async () => {
    let finishReading: (opened: OpenedBackup) => void = () => {}

    vi.mocked(openWithLedger).mockReturnValue(
      new Promise((resolve) => {
        finishReading = resolve
      }),
    )
    vi.stubGlobal('navigator', { hid: {} })
    startSession(saffronSession)
    await act(() => {
      render(h(OpenBackup, { file: { name: 'vault.txt', contents: '' }, onCancel: () => {} }), main)
    })

    const useLedger = [...main.querySelectorAll('button')].find(
      (button) => button.textContent === 'Use a Ledger',
    )

    await act(() => {
      useLedger?.click()
    })
    endSession(saffronSession)
    startSession(addressSession)
    await act(async () => {
      finishReading({} as OpenedBackup)
    })

    expect(restoreWallet).not.toHaveBeenCalled()
    expect(main.textContent).toContain(signInFirstMessage)
  })

  it('shows the wallet to nobody when its account signed out while it was set up', async () => {
    let finishRestoring: (secret: string) => void = () => {}

    vi.mocked(openWithLedger).mockResolvedValue({} as OpenedBackup)
    vi.mocked(restoreWallet).mockReturnValue(
      new Promise((resolve) => {
        finishRestoring = resolve
      }),
    )
    vi.stubGlobal('navigator', { hid: {} })
    startSession(saffronSession)
    await act(() => {
      render(h(OpenBackup, { file: { name: 'vault.txt', contents: '' }, onCancel: () => {} }), main)
    })

    const useLedger = [...main.querySelectorAll('button')].find(
      (button) => button.textContent === 'Use a Ledger',
    )

    await act(async () => {
      useLedger?.click()
    })
    expect(vi.mocked(restoreWallet).mock.calls).toEqual([[{}, saffronSession]])

    endSession(saffronSession)
    await act(async () => {
      finishRestoring('secret')
    })

    expect(showWallet).not.toHaveBeenCalled()
    expect(main.textContent).toContain(signInFirstMessage)
  })
})
