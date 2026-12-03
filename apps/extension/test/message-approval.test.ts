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
    address: 'bcrt1p7d86ep54kqwzyke26cz6uux398tmweaf0valsqtc3aukp22wvzsq7aanpq',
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
})
