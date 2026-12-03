import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { SendPreview } from '../src/shared/wallet-types'
import { settleMilliseconds } from '../src/ui/hooks/settled-window'
import { SendApproval } from '../src/ui/pages/approve/send-approval'
import { buttonNamed, inputEvent, screen, serve, show } from './popup-render'

const noAction = async () => undefined
const secret = '07'.repeat(32)
const digest = `0123abcd${'0'.repeat(52)}89ef`

function preview(fee: string, hashes: { kind: 'sha256'; digest: string }[]): SendPreview {
  return {
    planId: `plan-${fee}`,
    kind: 'bitcoin',
    picked: false,
    recipient: 'bcrt1qrecipient',
    amount: '10000',
    fee,
    feeRate: 1,
    virtualSize: Number(fee),
    leaving: String(10_000 + Number(fee)),
    spendPath: { signatureCount: 1, older: null, after: null, hashes },
    inputs: [],
    outputs: [],
    warnings: [],
    recipientCheck: { kind: 'first-time' },
    needsRecipientCheck: false,
    bump: null,
  }
}

function sendButton(): Element | undefined {
  return buttonNamed('Send')
}

beforeEach(() => {
  fakeBrowser.reset()
  serve(() => 'hold')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(async () => {
  await show(null)
  vi.useRealTimers()
})

describe("a miniscript wallet's send window", () => {
  it('offers each path with its fee, and asks for the chosen path’s secret', async () => {
    const approve = vi.fn(noAction)

    await show(
      h(SendApproval, {
        view: {
          kind: 'send',
          origin: 'https://site.example',
          network: 'regtest',
          walletId: 'vault',
          walletName: 'Vault',
          sends: [
            { pathIndex: 2, preview: preview('180', [{ kind: 'sha256', digest }]) },
            { pathIndex: 3, preview: preview('150', []) },
          ],
          ledger: null,
          problem: null,
        },
        actions: { approve, reject: noAction, rejectAndPause: null },
      }),
    )

    const choices = [...screen().querySelectorAll('button[aria-pressed]')]

    expect(choices.map((choice) => choice.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
    expect(screen().textContent).not.toContain('Secret for')
    expect(screen().querySelector('dl')?.textContent).toContain('Size150 vB')

    await act(() => {
      choices[0]?.dispatchEvent(new window.Event('click'))
    })

    expect(screen().textContent).toContain('Secret for sha256(0123abcd…89ef)')
    expect(sendButton()?.hasAttribute('disabled')).toBe(true)

    const field = screen().querySelector('input')

    if (!field) throw new Error('No secret field')

    field.value = secret
    await act(() => {
      field.dispatchEvent(inputEvent())
    })

    expect(sendButton()?.hasAttribute('disabled')).toBe(false)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(settleMilliseconds)
      window.dispatchEvent(new window.Event('pointerdown'))
      sendButton()?.dispatchEvent(new window.Event('click'))
    })

    expect(approve).toHaveBeenCalledWith('vault', {
      recipientChecked: false,
      ledger: null,
      pathIndex: 2,
      preimages: [secret],
    })
  })
})
