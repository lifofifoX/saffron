import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { OperationRequest, OperationResponse } from '../src/messaging/operations'
import { shortenAddress } from '../src/ui/format/address'
import { settleMilliseconds } from '../src/ui/hooks/settled-window'
import { WalletsScreen } from '../src/ui/pages/popup/wallets/wallets-screen'
import { applySnapshot, appState } from '../src/ui/stores/app'
import { currentScreen, resetTo } from '../src/ui/stores/navigation'
import {
  click,
  inputEvent,
  screen,
  serve,
  settle,
  show,
  submitEvent,
  walletSnapshot,
  walletState,
} from './popup-render'

const refusal = 'Saffron could not remove this wallet.'

// linkedom has no dialog or popover API and can't select an input's text, so the confirm sheet
// gets a stand-in for showModal and close, every menu one for hidePopover (its items are always in
// the page), and inputs one for select.
async function showWallets(
  backend: (request: OperationRequest) => OperationResponse | 'hold',
  totals: Record<string, string> = {},
): Promise<{ open: boolean }> {
  serve((request) =>
    request.operation === 'wallet.cachedTotals' ? { ok: true, result: totals } : backend(request),
  )
  await show(h(WalletsScreen, {}))

  window.HTMLInputElement.prototype.select ??= () => undefined

  for (const menu of screen().querySelectorAll('[role="menu"]')) {
    Object.assign(menu, { hidePopover() {} })
  }

  const [dialog] = [...screen().querySelectorAll('dialog')].map((sheet) =>
    Object.assign(sheet, {
      open: false,
      showModal() {
        this.open = true
      },
      close() {
        this.open = false
      },
    }),
  )

  if (!dialog) throw new Error('The screen has no confirm sheet')

  return dialog
}

function menuItem(wallet: string, name: string): HTMLButtonElement | undefined {
  const menu = screen().querySelector(`[role="menu"][aria-label="Options for ${wallet}"]`)

  return [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])].find((item) =>
    item.textContent?.startsWith(name),
  )
}

// Remove acts only on a press begun once its sheet has been open a moment, which this waits out.
async function openRemoval(): Promise<void> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await click(menuItem('second', 'Remove wallet'))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(settleMilliseconds)
  })
  vi.useRealTimers()
}

async function confirmRemoval(): Promise<void> {
  await openRemoval()
  await clickInSheet('Remove')
}

// linkedom runs a button's listener again when its click bubbles to the dialog's
// own listener, so this click doesn't bubble.
async function pressInSheet(name: string): Promise<void> {
  const button = [...(screen().querySelector('dialog')?.querySelectorAll('button') ?? [])].find(
    (candidate) => candidate.textContent === name,
  )

  if (!button) throw new Error(`No ${name} to click`)

  await act(() => {
    button.dispatchEvent(new window.Event('click'))
  })
}

async function clickInSheet(name: string): Promise<void> {
  await pressInSheet(name)
  await settle()
}

describe('Wallets screen', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    appState.value = {
      ...walletState(),
      wallets: ['first', 'second'].map((id) => ({
        id,
        name: id,
        kind: 'mnemonic',
        layout: 'lanes',
        parentWalletId: null,
        backupStep: null,
      })),
    }
  })

  afterEach(async () => {
    vi.useRealTimers()
    await show(null)
    resetTo({ name: 'home' })
  })

  it('shows why a removal failed, and drops it once one succeeds', async () => {
    let removals = 0
    const sheet = await showWallets((request) => {
      if (request.operation === 'app.state') return { ok: true, result: walletState() }

      removals += 1

      return removals === 1 ? { ok: false, error: refusal } : { ok: true, result: null }
    })

    await openRemoval()

    expect(sheet.open).toBe(true)

    await clickInSheet('Remove')

    expect(sheet.open).toBe(false)
    expect(screen().textContent).toContain(refusal)

    await confirmRemoval()

    expect(removals).toBe(2)
    expect(screen().textContent).not.toContain(refusal)
  })

  // Any other extension can open this page in a window it places, so the click that opens the
  // sheet and the one on Remove could both be a page's lure.
  it('refuses a Remove pressed before its sheet has been open a moment, as the second click of a double-click is', async () => {
    let removals = 0
    const sheet = await showWallets((request) => {
      if (request.operation === 'wallet.remove') removals += 1

      return { ok: true, result: walletState() }
    })

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await click(menuItem('second', 'Remove wallet'))
    await pressInSheet('Remove')
    vi.useRealTimers()
    await settle()

    expect(sheet.open).toBe(true)
    expect(removals).toBe(0)
  })

  it('drops an earlier error when another wallet is picked', async () => {
    await showWallets((request) => {
      if (request.operation === 'wallet.remove') return { ok: false, error: refusal }
      if (request.operation === 'wallet.select') return 'hold'

      return { ok: true, result: walletState() }
    })
    await confirmRemoval()

    expect(screen().textContent).toContain(refusal)

    await click(screen().querySelector('[aria-label="Wallets"] li button') ?? undefined)

    expect(screen().textContent).not.toContain(refusal)
  })

  it('lists each miniscript wallet under its seed, and keeps the seed until they are removed', async () => {
    const state = appState.value

    if (!state) throw new Error('No app state')

    appState.value = {
      ...state,
      wallets: [
        ...state.wallets,
        {
          id: 'vault',
          name: 'vault',
          kind: 'miniscript',
          layout: 'lanes',
          parentWalletId: 'first',
          backupStep: 'download',
        },
      ],
    }

    await showWallets(() => ({ ok: true, result: walletState() }))
    const underFirst = screen().querySelector('[aria-label="Miniscript wallets of first"]')

    expect(screen().querySelector('ul[aria-label="Recovery phrases"]')?.contains(underFirst)).toBe(
      true,
    )
    expect(underFirst?.textContent).toContain('vault')
    expect(
      screen().querySelector('[aria-label="Miniscript wallets of second"]')?.textContent,
    ).not.toContain('vault')

    const remove = menuItem('first', 'Remove wallet')

    expect(remove?.disabled).toBe(true)
    expect(remove?.textContent).toContain('Remove its miniscript wallets first')
    expect(menuItem('second', 'Remove wallet')?.disabled).toBe(false)

    await click(underFirst?.querySelector('[aria-label="Back up vault"]') ?? undefined)

    expect(currentScreen.value).toEqual({ name: 'wallet-details', walletId: 'vault' })
  })

  it('groups wallets by key source and shows each private key’s own address', async () => {
    const state = walletState()
    const seed = state.wallets[0]
    if (!seed) throw new Error('No seed')

    const keys = [
      { id: 'hot', name: 'Hot key', singleAddress: 'bcrt1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' },
      {
        id: 'cold',
        name: 'Cold key',
        singleAddress: 'bcrt1p7d86ep54kqwzyke26cz6uux398tmweaf0valsqtc3aukp22wvzsq7aanpq',
      },
    ]
    appState.value = {
      ...state,
      wallets: [
        { ...seed, id: 'device', name: 'Nano', kind: 'ledger', fingerprint: 'f5acc2fd' },
        ...keys.map((key) => ({
          ...seed,
          ...key,
          kind: 'private-key' as const,
          layout: 'single-address' as const,
        })),
        { ...seed, fingerprint: '73c5da0a' },
      ],
    }

    await showWallets(() => ({ ok: true, result: state }))

    const sections = ['Recovery phrases', 'Private keys', 'Ledger']
    const headings = [...screen().querySelectorAll('h2, h3')].map((heading) => heading.textContent)
    expect(headings.filter((heading) => sections.includes(heading ?? ''))).toEqual(sections)

    const seeds = screen().querySelector('ul[aria-label="Recovery phrases"]')
    expect(seeds?.querySelector('[data-testid="wallet-fingerprint"]')?.textContent).toBe('73c5da0a')

    const privateKeys = screen().querySelector('ul[aria-label="Private keys"]')
    for (const key of keys) {
      const address = privateKeys?.querySelector(`[title="${key.singleAddress}"]`)
      expect(address?.textContent).toBe(shortenAddress(key.singleAddress))
      expect(address?.closest('button')?.textContent).toContain(key.name)
    }
    expect(privateKeys?.querySelector('[aria-label^="Add miniscript wallet"]')).toBeNull()
    const ledger = screen().querySelector('ul[aria-label="Ledger"]')
    expect(ledger?.textContent).toContain('Nano')
    expect(ledger?.querySelector('[data-testid="wallet-fingerprint"]')?.textContent).toBe(
      'f5acc2fd',
    )
    expect(menuItem('Hot key', 'Show recovery phrase')).toBeUndefined()
    expect(menuItem('Hot key', 'Scan more addresses')).toBeUndefined()
    expect(menuItem('Nano', 'Scan more addresses')).toBeUndefined()
  })

  it("opens a seed's recovery phrase from its menu, and offers none for a miniscript wallet", async () => {
    const state = appState.value

    if (!state) throw new Error('No app state')

    appState.value = {
      ...state,
      wallets: [
        ...state.wallets,
        {
          id: 'vault',
          name: 'vault',
          kind: 'miniscript',
          layout: 'lanes',
          parentWalletId: 'first',
          backupStep: null,
        },
      ],
    }

    await showWallets(() => ({ ok: true, result: walletState() }))

    expect(menuItem('vault', 'Show recovery phrase')).toBeUndefined()
    expect(menuItem('vault', 'Scan more addresses')).toBeUndefined()
    expect(menuItem('first', 'Details')).toBeUndefined()
    expect(menuItem('first', 'Scan more addresses')?.disabled).toBe(false)
    expect(menuItem('second', 'Scan more addresses')?.disabled).toBe(true)
    expect(menuItem('second', 'Scan more addresses')?.textContent).toContain(
      'Switch to this wallet first',
    )
    expect(screen().querySelector('[aria-label="Back up vault"]')).toBeNull()

    await click(menuItem('first', 'Scan more addresses'))
    expect(currentScreen.value).toEqual({ name: 'scan-addresses' })

    resetTo({ name: 'wallets' })
    await click(menuItem('first', 'Show recovery phrase'))

    expect(currentScreen.value).toEqual({ name: 'recovery-phrase', walletId: 'first' })

    resetTo({ name: 'wallets' })
    await click(menuItem('vault', 'Details'))

    expect(currentScreen.value).toEqual({ name: 'wallet-details', walletId: 'vault' })
  })

  it("shows each wallet's total from its last sync, and none for a wallet not synced yet", async () => {
    const state = appState.value
    if (!state) throw new Error('No app state')
    appState.value = { ...state, snapshot: null }

    await showWallets(() => ({ ok: true, result: walletState() }), { second: '150000000' })
    await settle()

    const totals = [...screen().querySelectorAll('ul[aria-label="Recovery phrases"] > li')].map(
      (row) => row.querySelector('[data-testid="wallet-total"]')?.textContent ?? null,
    )

    expect(totals).toEqual([null, '1.5'])
  })

  it('updates the active row when a scan finishes after returning to Wallets', async () => {
    await showWallets(() => 'hold', { first: '0', second: '150000000' })
    await settle()
    const rowTotals = () =>
      [...screen().querySelectorAll('[data-testid="wallet-total"]')].map(
        (total) => total.textContent,
      )
    expect(rowTotals()).toEqual(['0', '1.5'])

    await act(() => {
      applySnapshot(
        walletSnapshot({
          syncedAt: 2,
          balances: { total: '50000', available: '50000', pending: '0', protected: '0' },
        }),
      )
    })
    expect(rowTotals()).toEqual(['0.0005', '1.5'])
  })

  it('renames a wallet in its row, and keeps the name on Escape', async () => {
    const renames: unknown[] = []

    await showWallets((request) => {
      if (request.operation === 'wallet.rename') renames.push(request.payload)

      return { ok: true, result: request.operation === 'app.state' ? walletState() : null }
    })
    await click(menuItem('second', 'Rename'))

    const field = () => screen().querySelector<HTMLInputElement>('input[aria-label="Wallet name"]')

    await act(() => {
      field()?.dispatchEvent(Object.assign(new window.Event('keydown'), { key: 'Escape' }))
    })

    expect(field()).toBeNull()

    await click(menuItem('second', 'Rename'))
    await act(() => {
      const input = field()

      if (!input) throw new Error('The row has no name field')

      input.value = '  Savings  '
      input.dispatchEvent(inputEvent())
    })
    await act(() => {
      field()?.closest('form')?.dispatchEvent(submitEvent())
    })
    await settle()

    expect(renames).toEqual([{ walletId: 'second', name: 'Savings' }])
    expect(field()).toBeNull()
  })
})
