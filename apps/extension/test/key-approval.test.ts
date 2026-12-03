import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { ApprovalView } from '../src/shared/approval-types'
import { settleMilliseconds } from '../src/ui/hooks/settled-window'
import type { ApprovalActions } from '../src/ui/pages/approve/approval-app'
import { KeyApproval } from '../src/ui/pages/approve/key-approval'
import { buttonNamed, click, screen, serve, show } from './popup-render'

type KeyView = Extract<ApprovalView, { kind: 'miniscript-key' }>

const hot = { walletId: 'hot', name: 'Hot', key: "[11111111/87'/1'/0']tpubHot" }
const cold = { walletId: 'cold', name: 'Cold', key: "[22222222/87'/1'/0']tpubCold" }

function viewOf(seeds: KeyView['seeds']): KeyView {
  return {
    kind: 'miniscript-key',
    origin: 'https://portal.example',
    network: 'regtest',
    seeds,
    hasLedger: false,
    proof: null,
    problem: null,
  }
}

function shownKey(): string | null | undefined {
  return screen().querySelector('[data-testid="approval-key"]')?.textContent
}

function shareButton(): Element {
  const button = buttonNamed('Share key')

  if (!button) throw new Error('No Share key button')

  return button
}

// Approve acts once the window has settled, on a click whose press began after that.
async function approve(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(settleMilliseconds)
  })
  await act(() => {
    window.dispatchEvent(new window.Event('pointerdown'))
  })
  await click(shareButton())
}

async function showWindow(seeds: KeyView['seeds']): Promise<ReturnType<typeof vi.fn>> {
  const approved = vi.fn(async () => undefined)
  const actions: ApprovalActions = {
    approve: approved,
    reject: async () => undefined,
    rejectAndPause: null,
  }

  await show(h(KeyApproval, { view: viewOf(seeds), actions }))

  return approved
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

it('shares the one recovery phrase’s key without asking which', async () => {
  const approved = await showWindow([hot])

  expect(shownKey()).toBe(hot.key)
  expect(screen().querySelector('select[aria-label="Wallet"]')).toBeNull()

  await approve()

  expect(approved).toHaveBeenCalledWith('hot')
})

it('selects the first recovery phrase by default and lets the user switch', async () => {
  const approved = await showWindow([hot, cold])
  const picker = screen().querySelector<HTMLSelectElement>('select[aria-label="Wallet"]')

  if (!picker) throw new Error('Missing wallet picker')

  expect(shownKey()).toBe(hot.key)
  expect([...picker.options].map((option) => option.textContent)).toEqual(['Hot', 'Cold'])
  expect(shareButton().hasAttribute('disabled')).toBe(false)

  await act(() => {
    picker.selectedIndex = 1
    picker.dispatchEvent(new window.Event('change', { bubbles: true }))
  })

  expect(shownKey()).toBe(cold.key)

  await approve()

  expect(approved).toHaveBeenCalledWith('cold')
})

it('approves the default recovery phrase without changing the picker', async () => {
  const approved = await showWindow([hot, cold])

  expect(shownKey()).toBe(hot.key)

  await approve()

  expect(approved).toHaveBeenCalledWith('hot')
})
