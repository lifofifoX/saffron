import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { OperationRequest } from '../src/messaging/operations'
import {
  type ActivityEntry,
  type ActivityList,
  type AppState,
  activityPageSize,
  type WalletSnapshot,
} from '../src/shared/wallet-types'
import { ActivityTab } from '../src/ui/pages/popup/home/activity-tab'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { buttonNamed, click, screen, serve, settle, show, walletState } from './popup-render'

function entry(number: number, overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    txid: number.toString(16).padStart(64, '0'),
    netValue: '1000',
    confirmations: number,
    blockHeight: 1_000 - number,
    blockTime: 1_700_000_000 - number * 600,
    bump: null,
    ...overrides,
  }
}

function entries(from: number, to: number): ActivityEntry[] {
  return Array.from({ length: to - from + 1 }, (_, offset) => entry(from + offset))
}

function rows(): string[] {
  return [...screen().querySelectorAll('[aria-label="Activity"] li button')].map(
    (row) => row.getAttribute('data-testid')?.slice('activity-'.length) ?? '',
  )
}

function txids(listed: ActivityEntry[]): string[] {
  return listed.map(({ txid }) => txid)
}

// The ring Load more shows while its read is under way.
function spinner(): Element | null {
  return buttonNamed('Load more')?.querySelector('[aria-hidden="true"]') ?? null
}

function serveActivity(answer: (count: number) => ActivityList | string): OperationRequest[] {
  return serve((request) => {
    if (request.operation !== 'wallet.activity') return 'hold'

    const answered = answer((request.payload as { count: number }).count)

    return typeof answered === 'string'
      ? { ok: false, error: answered }
      : { ok: true, result: answered }
  }).requests
}

// The app state once the page shows a second wallet.
function onSecondWallet(snapshot: Partial<WalletSnapshot>): AppState {
  const state = walletState({ ...snapshot, walletId: 'second' })
  const [first] = state.wallets

  if (!first) throw new Error('The fixture has no wallet')

  return {
    ...state,
    wallets: [first, { ...first, id: 'second', name: 'second' }],
    activeWalletId: 'second',
  }
}

beforeEach(() => {
  fakeBrowser.reset()
  resetSyncTracking()
})

afterEach(async () => {
  await show(null)
  appState.value = null
})

describe("Activity's Load more", () => {
  it('is offered only while the wallet has older transactions than the list', async () => {
    serve(() => 'hold')
    appState.value = walletState({ activity: entries(1, 3) })
    await show(h(ActivityTab, {}))

    expect(rows()).toHaveLength(3)
    expect(buttonNamed('Load more')).toBeUndefined()

    await act(() => {
      appState.value = walletState({ activity: entries(1, 3), moreActivity: true, syncedAt: 2 })
    })

    expect(buttonNamed('Load more')).toBeDefined()
  })

  it('asks for a page more than it lists, and lists the older ones under the sync’s', async () => {
    const all = entries(1, 120)
    const requests = serveActivity((count) => ({
      activity: all.slice(0, count),
      more: count < all.length,
    }))

    appState.value = walletState({ activity: all.slice(0, 49), moreActivity: true })
    await show(h(ActivityTab, {}))
    await click(buttonNamed('Load more'))
    await settle()

    expect(requests.map(({ payload }) => payload)).toEqual([{ count: 49 + activityPageSize }])
    expect(rows()).toEqual(txids(all.slice(0, 99)))

    await click(buttonNamed('Load more'))
    await settle()

    expect(requests.at(-1)?.payload).toEqual({ count: 99 + activityPageSize })
    expect(rows()).toEqual(txids(all))
    expect(buttonNamed('Load more')).toBeUndefined()
  })

  it('offers to load a wallet’s transactions when a sync could list none of them', async () => {
    serveActivity(() => ({ activity: entries(1, 2), more: false }))
    appState.value = walletState({ activity: [], moreActivity: true })
    await show(h(ActivityTab, {}))

    expect(screen().textContent).not.toContain('No transactions yet.')

    await click(buttonNamed('Load more'))
    await settle()

    expect(rows()).toEqual(txids(entries(1, 2)))
  })

  it('keeps the older ones under a newer sync’s, without one that sync lists or a pending one it dropped', async () => {
    const replaced = entry(900, { confirmations: 0, blockTime: null })
    const older = entries(1, 60)

    serveActivity(() => ({ activity: [replaced, ...older], more: true }))
    appState.value = walletState({
      activity: [replaced, ...older.slice(0, 10)],
      moreActivity: true,
    })
    await show(h(ActivityTab, {}))
    await click(buttonNamed('Load more'))
    await settle()

    expect(rows()).toEqual(txids([replaced, ...older]))

    const arrived = entry(0, { confirmations: 1 })

    await act(() => {
      appState.value = walletState({
        activity: [arrived, ...older.slice(0, 9)],
        moreActivity: true,
        syncedAt: 2,
      })
    })

    expect(rows()).toEqual(txids([arrived, ...older]))
    expect(buttonNamed('Load more')).toBeDefined()
  })

  it('says why a read failed, and asks again on the next click', async () => {
    let failing = true
    const requests = serveActivity((count) =>
      failing
        ? 'The Esplora server returned an error.'
        : { activity: entries(1, count), more: true },
    )

    appState.value = walletState({ activity: entries(1, 10), moreActivity: true })
    await show(h(ActivityTab, {}))
    await click(buttonNamed('Load more'))
    await settle()

    expect(screen().querySelector('[role="alert"]')?.textContent).toBe(
      'The Esplora server returned an error.',
    )
    expect(rows()).toHaveLength(10)

    failing = false
    await click(buttonNamed('Load more'))
    await settle()

    expect(screen().querySelector('[role="alert"]')).toBeNull()
    expect(rows()).toHaveLength(60)
    expect(requests).toHaveLength(2)
  })

  it('turns a ring on the button while it reads, and takes no other click until then', async () => {
    const { requests, held } = serve(() => 'hold')

    appState.value = walletState({ activity: entries(1, 10), moreActivity: true })
    await show(h(ActivityTab, {}))

    expect(spinner()).toBeNull()

    await click(buttonNamed('Load more'))

    expect(spinner()).not.toBeNull()
    expect(buttonNamed('Load more')?.getAttribute('aria-busy')).toBe('true')
    expect(buttonNamed('Load more')?.hasAttribute('disabled')).toBe(true)

    await click(buttonNamed('Load more'))

    expect(requests).toHaveLength(1)

    await act(async () => {
      held[0]?.respond({ ok: true, result: { activity: entries(1, 60), more: true } })
      await Promise.resolve()
    })
    await settle()

    expect(rows()).toHaveLength(60)
    expect(spinner()).toBeNull()
    expect(buttonNamed('Load more')?.hasAttribute('disabled')).toBe(false)
  })

  it('drops the older ones with the wallet they are of', async () => {
    serveActivity(() => ({ activity: entries(1, 60), more: false }))
    appState.value = walletState({ activity: entries(1, 10), moreActivity: true })
    await show(h(ActivityTab, {}))
    await click(buttonNamed('Load more'))
    await settle()

    expect(rows()).toHaveLength(60)

    await act(() => {
      appState.value = onSecondWallet({ activity: entries(200, 201) })
    })

    expect(rows()).toEqual(txids(entries(200, 201)))

    await act(() => {
      appState.value = walletState({ activity: entries(1, 10), moreActivity: true, syncedAt: 3 })
    })

    expect(rows()).toHaveLength(10)
  })

  it('reads for the wallet now on screen while another wallet’s read is under way, and lists neither’s answer under the other', async () => {
    const { requests, held } = serve(() => 'hold')

    appState.value = walletState({ activity: entries(1, 10), moreActivity: true })
    await show(h(ActivityTab, {}))
    await click(buttonNamed('Load more'))
    await act(() => {
      appState.value = onSecondWallet({ activity: entries(200, 201), moreActivity: true })
    })

    expect(buttonNamed('Load more')?.hasAttribute('disabled')).toBe(false)

    await click(buttonNamed('Load more'))

    expect(requests.map(({ shownWalletId }) => shownWalletId)).toEqual(['first', 'second'])

    await act(async () => {
      held[0]?.respond({ ok: true, result: { activity: entries(1, 60), more: false } })
      await Promise.resolve()
    })
    await settle()

    expect(rows()).toEqual(txids(entries(200, 201)))
    expect(spinner()).not.toBeNull()

    await act(async () => {
      held[1]?.respond({ ok: true, result: { activity: entries(200, 203), more: false } })
      await Promise.resolve()
    })
    await settle()

    expect(rows()).toEqual(txids(entries(200, 203)))
  })

  it('says nothing of a read that failed for a wallet no longer on screen', async () => {
    const { held } = serve(() => 'hold')

    appState.value = walletState({ activity: entries(1, 10), moreActivity: true })
    await show(h(ActivityTab, {}))
    await click(buttonNamed('Load more'))
    await act(() => {
      appState.value = onSecondWallet({ activity: entries(200, 201), moreActivity: true })
    })
    await act(async () => {
      held[0]?.respond({ ok: false, error: 'The Esplora server returned an error.' })
      await Promise.resolve()
    })
    await settle()

    expect(screen().querySelector('[role="alert"]')).toBeNull()
    expect(rows()).toEqual(txids(entries(200, 201)))
  })
})
