import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { RefusedApproval } from '../src/ui/pages/approve/refused-approval'
import { buttonLabelled, buttonNamed, menuItemNamed, screen, serve, show } from './popup-render'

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
  it('shows why, with Reject and its pause menu, and nothing to approve', async () => {
    await show(
      h(RefusedApproval, {
        view,
        actions: { approve: noAction, reject: noAction },
      }),
    )

    expect(screen().textContent).toContain(view.problem)
    expect(screen().textContent).toContain('https://site.example')
    expect(buttonNamed('Reject')).toBeDefined()
    expect(buttonLabelled('More reject options')).toBeDefined()
    expect(
      menuItemNamed('More reject options', 'Reject, and pause this site for a minute'),
    ).toBeDefined()
    expect(screen().querySelectorAll('footer button')).toHaveLength(3)
  })
})
