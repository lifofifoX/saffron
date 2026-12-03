import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { RefusedApproval } from '../src/ui/pages/approve/refused-approval'
import { screen, serve, show } from './popup-render'

const view = {
  kind: 'refused' as const,
  origin: 'https://site.example',
  problem: "None of Saffron's recovery phrases holds a key that opens this backup",
}
const noAction = async () => undefined

beforeEach(() => {
  fakeBrowser.reset()
  serve(() => 'hold')
})

afterEach(async () => {
  await show(null)
})

describe('a refused request', () => {
  it('shows why, with Reject and the pause, and nothing to approve', async () => {
    await show(
      h(RefusedApproval, {
        view,
        actions: { approve: noAction, reject: noAction, rejectAndPause: noAction },
      }),
    )

    const buttons = [...screen().querySelectorAll('button')].map((button) => button.textContent)

    expect(screen().textContent).toContain(view.problem)
    expect(screen().textContent).toContain('https://site.example')
    expect(buttons).toEqual(['Reject', 'Reject, and pause this site for a minute'])
  })
})
