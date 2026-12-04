import { h } from 'preact'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { ApprovalView } from '../src/shared/approval-types'
import type { ApprovalActions } from '../src/ui/pages/approve/approval-app'
import { MessageApproval } from '../src/ui/pages/approve/message-approval'
import { screen, serve, show } from './popup-render'

const actions: ApprovalActions = {
  approve: async () => undefined,
  reject: async () => undefined,
  rejectAndPause: null,
}

const ordinalsAddress = 'bcrt1p7d86ep54kqwzyke26cz6uux398tmweaf0valsqtc3aukp22wvzsq7aanpq'
const paymentAddress = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'

beforeEach(() => {
  fakeBrowser.reset()
  serve(() => 'hold')
})

afterEach(async () => {
  await show(null)
})

// Approve acts only while the end of the request's scrolling area is on screen, so nothing in a
// request may scroll on its own: text below such a box's edge would be signed without being shown.
it('draws a message whole, in no box that scrolls on its own', async () => {
  const text = `Sign in to site.example${'\n'.repeat(40)}and sign whatever follows`
  const view: Extract<ApprovalView, { kind: 'sign-message' }> = {
    kind: 'sign-message',
    origin: 'https://site.example',
    network: 'regtest',
    walletId: 'first',
    walletName: 'first',
    address: ordinalsAddress,
    messages: [{ text, type: 'bip322-simple' }],
    ledger: null,
    problem: null,
  }

  await show(h(MessageApproval, { view, actions }))

  const request = screen().querySelector('main')
  const clipped = [...(request?.querySelectorAll('*') ?? [])].filter((element) =>
    /(^|\s)(overflow-|max-h-)/.test(element.getAttribute('class') ?? ''),
  )

  expect(request?.querySelector('[data-testid="approval-message"]')?.textContent).toBe(text)
  expect(clipped).toEqual([])
  expect(screen().querySelector('[data-testid="approval-wallet"]')?.textContent).toBe('first')
  expect(screen().querySelector('[data-testid="approval-address"]')?.textContent).toBe(
    ordinalsAddress,
  )
  expect(screen().querySelector('button[aria-label="Copy address"]')).not.toBeNull()
})

it('groups per-message signers with their protocol badge and copy buttons', async () => {
  const view: Extract<ApprovalView, { kind: 'sign-message' }> = {
    kind: 'sign-message',
    origin: 'https://market.example',
    network: 'regtest',
    walletId: 'hot',
    walletName: 'Hot',
    address: ordinalsAddress,
    messages: [
      {
        text: 'Verify protected address',
        type: 'bip322-simple',
        signer: { address: ordinalsAddress, purpose: 'ordinals' },
      },
      {
        text: 'Verify payment identity',
        type: 'ecdsa',
        signer: { address: paymentAddress, purpose: 'payment' },
      },
    ],
    ledger: null,
    problem: null,
  }

  await show(h(MessageApproval, { view, actions }))

  const request = screen().querySelector('main')
  const clipped = [...(request?.querySelectorAll('*') ?? [])].filter((element) =>
    /(^|\s)(overflow-|max-h-)/.test(element.getAttribute('class') ?? ''),
  )
  const shown = [...(request?.querySelectorAll('[data-testid="approval-message"]') ?? [])].map(
    (element) => element.textContent,
  )

  expect(clipped).toEqual([])
  expect(shown).toEqual(['Verify protected address', 'Verify payment identity'])
  expect(screen().querySelector('[data-testid="approval-wallet"]')?.textContent).toBe('Hot')
  expect(screen().textContent).toContain('No coins move')
  expect(screen().textContent).toContain('Protected address')
  expect(screen().textContent).toContain('Payment identity')
  expect(screen().textContent).toContain('BIP322')
  expect(screen().textContent).toContain('Legacy (ECDSA)')
  expect(screen().querySelector('button[aria-label="Copy protected address"]')).not.toBeNull()
  expect(screen().querySelector('button[aria-label="Copy payment address"]')).not.toBeNull()
})
