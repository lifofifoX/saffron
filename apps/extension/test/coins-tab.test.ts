import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { ordUnreachableMessage } from '../src/background/services/sync'
import type { OperationResponse } from '../src/messaging/operations'
import { shortOutpoint } from '../src/shared/outpoint'
import { sessionKeys } from '../src/shared/storage-keys'
import type { InscriptionAddresses, SnapshotUtxo } from '../src/shared/wallet-types'
import { elsewhereMessage, nothingOnPrimaryMessage } from '../src/ui/format/coins-elsewhere'
import { HomeScreen } from '../src/ui/pages/popup/home/home-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { coinLane } from '../src/ui/stores/coin-view'
import { currentScreen, resetTo } from '../src/ui/stores/navigation'
import {
  buttonNamed,
  click,
  inputEvent,
  remoteWalletState,
  screen,
  serve,
  settle,
  show,
  snapshotInscription,
  snapshotUtxo,
  submitEvent,
  walletSnapshot,
  walletState,
} from './popup-render'

const coin = snapshotUtxo()

const synced: OperationResponse = { ok: true, result: walletSnapshot({ utxos: [coin] }) }

async function showCoinsTab(): Promise<void> {
  await show(h(HomeScreen, {}))
  await openCoinsTab()
}

// linkedom has no popover or dialog API, so the sort menu gets a stand-in for hidePopover (its items
// are always in the page) and the coin sheet one for showModal and close.
async function openCoinsTab(): Promise<void> {
  await click(buttonNamed('Coins'))

  for (const menu of screen().querySelectorAll('[role="menu"]')) {
    Object.assign(menu, { hidePopover() {} })
  }

  for (const dialog of screen().querySelectorAll('dialog')) {
    Object.assign(dialog, {
      open: false,
      showModal() {
        this.open = true
      },
      close() {
        this.open = false
      },
    })
  }
}

function sortItem(name: string): HTMLButtonElement | undefined {
  const menu = screen().querySelector('[role="menu"][aria-label="Sort coins"]')

  return [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])].find(
    (item) => item.textContent === name,
  )
}

function rows(): Element[] {
  return [...screen().querySelectorAll('[aria-label="Coins"] li')]
}

function rowTexts(): (string | null)[] {
  return rows().map((row) => row.textContent)
}

async function openCoin(index: number): Promise<HTMLDialogElement> {
  await click(rows()[index]?.querySelector('button') ?? undefined)

  const sheet = screen().querySelector('dialog')

  if (!sheet?.open) throw new Error('The coin sheet did not open')

  return sheet
}

async function lockFromCoinsTab(): Promise<void> {
  await show(h(HomeScreen, {}))
  await settle()
  await openCoinsTab()
  await openCoin(0)
  await click(buttonNamed('Lock coin'))
  await settle()
}

describe('locking a coin', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState({ utxos: [coin] })
  })

  afterEach(async () => {
    await show(null)
  })

  it('shows the sync error, not a failed lock, when the sync after it fails', async () => {
    let syncs = 0

    serve((request) => {
      if (request.operation !== 'wallet.sync') return { ok: true, result: null }

      syncs += 1

      return syncs === 1 ? synced : { ok: false, error: ordUnreachableMessage }
    })
    await lockFromCoinsTab()

    expect(syncs).toBe(2)
    expect(screen().querySelector('[role="alert"]')?.textContent).toContain(ordUnreachableMessage)
    expect(screen().querySelector('[aria-label="Coins"]')).toBeNull()
  })

  it('clears a lock error once a new snapshot arrives', async () => {
    serve((request) =>
      request.operation === 'utxo.setLocked'
        ? { ok: false, error: 'The lock could not be saved.' }
        : synced,
    )
    await lockFromCoinsTab()

    expect(screen().textContent).toContain('The lock could not be saved.')

    appState.value = walletState({ syncedAt: 2, utxos: [coin] })
    await settle()

    expect(screen().textContent).not.toContain('The lock could not be saved.')
  })
})

describe('the Pending badge', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    serve(() => 'hold')
  })

  afterEach(async () => {
    await show(null)
  })

  it('marks the coins the snapshot says are pending', async () => {
    appState.value = walletState({
      utxos: [
        { ...coin, outpoint: `${'b'.repeat(64)}:0`, confirmations: 0, pending: true },
        { ...coin, outpoint: `${'c'.repeat(64)}:0`, pending: true },
        coin,
      ],
    })
    await show(h(HomeScreen, {}))
    await click(buttonNamed('Coins'))

    const rows = [...screen().querySelectorAll('[aria-label="Coins"] li')]

    expect(rows.map((row) => row.textContent?.includes('Pending'))).toEqual([true, true, false])
  })
})

describe('labelling a coin', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
  })

  afterEach(async () => {
    await show(null)
  })

  it('saves the label, then reads the labels again', async () => {
    const state = walletState({ utxos: [coin] })
    const labelled = remoteWalletState({ coinLabels: { [coin.outpoint]: 'Note' } })
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') return { ok: true, result: labelled }
      if (request.operation === 'utxo.setLabel') return { ok: true, result: null }

      return 'hold'
    })

    await fakeBrowser.storage.session.set({
      [sessionKeys.snapshot('first', 'regtest')]: state.snapshot,
    })
    appState.value = state
    await showCoinsTab()
    await openCoin(0)

    // linkedom can't select an input's text, so inputs get a stand-in for select.
    window.HTMLInputElement.prototype.select ??= () => undefined
    await click(buttonNamed('Add label'))

    const field = screen().querySelector<HTMLInputElement>('input[aria-label="Coin label"]')

    if (!field) throw new Error('No label field')

    field.value = ' Note '
    await act(() => {
      field.dispatchEvent(inputEvent())
    })
    await act(() => {
      field.closest('form')?.dispatchEvent(submitEvent())
    })
    await settle()

    expect(requests.find((request) => request.operation === 'utxo.setLabel')?.payload).toEqual({
      outpoint: coin.outpoint,
      label: 'Note',
    })
    expect(screen().querySelector('[data-testid="coin-label"]')?.textContent).toBe('Note')
  })

  it('removes a label from the sheet', async () => {
    const labelled = { ...walletState({ utxos: [coin] }), coinLabels: { [coin.outpoint]: 'Note' } }
    const { requests } = serve((request) => {
      if (request.operation === 'app.state')
        return { ok: true, result: walletState({ utxos: [coin] }) }
      if (request.operation === 'utxo.setLabel') return { ok: true, result: null }

      return 'hold'
    })

    appState.value = labelled
    await showCoinsTab()
    await openCoin(0)
    await click(screen().querySelector('[aria-label="Remove label"]') ?? undefined)
    await settle()

    expect(requests.find((request) => request.operation === 'utxo.setLabel')?.payload).toEqual({
      outpoint: coin.outpoint,
      label: '',
    })
    expect(screen().querySelector('[data-testid="coin-label"]')).toBeNull()
  })
})

describe('coin rows', () => {
  const inscribed = snapshotUtxo({
    outpoint: `${'d'.repeat(64)}:0`,
    address: 'bcrt1pordinals',
    role: 'ordinals',
    confirmations: 12,
    inscriptionCount: 23,
    protectionReasons: ['ordinals-address'],
  })
  const pending = snapshotUtxo({
    outpoint: `${'e'.repeat(64)}:1`,
    value: '30000',
    confirmations: 0,
    pending: true,
  })
  const old = snapshotUtxo({ outpoint: `${'b'.repeat(64)}:2`, value: '5000', confirmations: 90 })

  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    resetTo({ name: 'home' })
    localStorage.clear()
    coinLane.value = 'payment'
    serve(() => 'hold')
  })

  afterEach(async () => {
    await show(null)
  })

  async function showCoins(
    labels: Record<string, string> = {},
    layout: 'lanes' | 'single-address' = 'lanes',
  ): Promise<void> {
    const state = walletState({
      utxos: [inscribed, { ...coin, confirmations: 1 }, pending, old],
      inscriptions: [
        snapshotInscription({ id: 'firsti0', number: 41, outpoint: inscribed.outpoint }),
        snapshotInscription({
          id: `${'f'.repeat(64)}i0`,
          number: null,
          outpoint: inscribed.outpoint,
        }),
      ],
    })

    appState.value = {
      ...state,
      wallets: state.wallets.map((wallet) => ({ ...wallet, layout })),
      coinLabels: labels,
    }
    await showCoinsTab()
  }

  it('lists payment coins newest first, and the ordinals address apart', async () => {
    await showCoins()

    expect(buttonNamed('Payment 3')?.getAttribute('aria-pressed')).toBe('true')
    expect(rowTexts().map((row) => row?.includes('Pending'))).toEqual([true, false, false])
    expect(rowTexts().some((row) => row?.includes('confirmation'))).toBe(false)
    expect(rowTexts().some((row) => row?.includes(':'))).toBe(false)

    await click(buttonNamed('Protected 1'))

    expect(rowTexts()).toHaveLength(1)
    expect(rows()[0]?.querySelector('.truncate')?.textContent).toBe('#41')
    expect(rowTexts()[0]).toContain('+22')
    expect(rowTexts()[0]).not.toContain('Protected')
  })

  describe('with coins on other protected addresses', () => {
    const elsewhere = [1, 2].map((index) =>
      snapshotUtxo({
        outpoint: `${'c'.repeat(64)}:${index}`,
        address: 'bcrt1pother',
        role: 'ordinals',
        value: `${index}000`,
        plain: false,
        protectionReasons: ['ordinals-address'],
      }),
    )
    const elsewhereLine = () =>
      screen().querySelector('[data-testid="coins-elsewhere"]')?.textContent

    async function showProtected(
      utxos: SnapshotUtxo[],
      addresses: InscriptionAddresses = 'primary',
    ): Promise<void> {
      const state = walletState({ utxos })

      appState.value = {
        ...state,
        settings: { ...state.settings, inscriptionAddresses: addresses },
      }
      coinLane.value = 'ordinals'
      await showCoinsTab()
    }

    it("lists the primary address's coins under Protected, and says how many it leaves out", async () => {
      await showProtected([inscribed, coin, ...elsewhere])

      expect(buttonNamed('Payment 1')).toBeDefined()
      expect(buttonNamed('Protected 1')?.getAttribute('aria-pressed')).toBe('true')
      expect(rowTexts()).toHaveLength(1)
      expect(elsewhereLine()).toBe(elsewhereMessage(2))

      await click(buttonNamed('Payment 1'))

      expect(rowTexts()).toHaveLength(1)
      expect(elsewhereLine()).toBeUndefined()
    })

    it('lists every protected address once Settings shows all addresses', async () => {
      await showProtected([inscribed, coin, ...elsewhere], 'all')

      expect(buttonNamed('Protected 3')?.getAttribute('aria-pressed')).toBe('true')
      expect(rowTexts()).toHaveLength(3)
      expect(elsewhereLine()).toBeUndefined()
    })

    it('says so when the primary address holds nothing', async () => {
      await showProtected([coin, ...elsewhere])

      expect(buttonNamed('Protected 0')?.getAttribute('aria-pressed')).toBe('true')
      expect(rowTexts()).toHaveLength(0)
      expect(screen().textContent).toContain(nothingOnPrimaryMessage)
      expect(elsewhereLine()).toBe(elsewhereMessage(2))
    })

    it('lists every coin of a wallet with one protected address, which has no primary', async () => {
      const state = walletState({ utxos: [inscribed, coin, ...elsewhere] })

      appState.value = { ...state, primaryOrdinalsAddress: null }
      coinLane.value = 'ordinals'
      await showCoinsTab()

      expect(rowTexts()).toHaveLength(3)
      expect(elsewhereLine()).toBeUndefined()
    })
  })

  it('sorts by size or age, and keeps the order chosen', async () => {
    const values = () =>
      rows().map((row) => row.querySelector('[data-testid="coin-amount"]')?.textContent)

    await showCoins()
    await click(sortItem('Largest'))

    expect(values()).toEqual(['0.0003', '0.0001', '0.00005'])

    await click(sortItem('Oldest'))

    expect(values()).toEqual(['0.00005', '0.0001', '0.0003'])

    await show(null)
    await showCoinsTab()

    expect(values()).toEqual(['0.00005', '0.0001', '0.0003'])
    expect(sortItem('Oldest')?.querySelector('svg')).not.toBeNull()
    expect(sortItem('Newest')?.querySelector('svg')).toBeNull()
  })

  it("keeps the order's menu at the end of the bar that switches the coins, and only while Coins lists several", async () => {
    const sortButton = () => screen().querySelector('button[aria-label="Sort coins"]')
    const bar = () => screen().querySelector('[aria-label="Coins to show"]')?.parentElement

    await showCoins()

    expect(bar()?.closest('[role="tabpanel"]')).not.toBeNull()
    expect(bar()?.contains(sortButton())).toBe(true)

    await click(buttonNamed('Activity'))

    expect(sortButton()).toBeNull()

    await show(null)
    appState.value = walletState({ utxos: [coin] })
    await showCoinsTab()

    expect(rows()).toHaveLength(1)
    expect(sortButton()).toBeNull()
  })

  it("lists a single-address wallet's coins together", async () => {
    await showCoins({}, 'single-address')

    expect(buttonNamed('Payment 3')).toBeUndefined()
    expect(screen().textContent).toContain('4 coins')
    expect(rowTexts()).toHaveLength(4)
    expect(
      screen().querySelector('button[aria-label="Sort coins"]')?.closest('[role="tabpanel"]'),
    ).not.toBeNull()
  })

  it('marks a coin the user locked, and offers to unlock it', async () => {
    appState.value = walletState({ utxos: [{ ...coin, protectionReasons: ['user-locked'] }] })
    await showCoinsTab()

    expect(rows()[0]?.querySelector('[data-testid="coin-locked"]')).not.toBeNull()

    const sheet = await openCoin(0)

    expect(sheet.querySelector('[data-testid="coin-sheet-locked"]')?.textContent).toBe('Locked')
    expect(buttonNamed('Unlock coin')).toBeDefined()
    expect(sheet.querySelector('[title="Copy address"]')).not.toBeNull()
    expect(sheet.textContent).toContain(shortOutpoint(coin.outpoint))
    expect(sheet.textContent).not.toContain(coin.outpoint)
  })

  it("heads a coin's sheet with its amount, and says what keeps it waiting or out of sends there", async () => {
    await showCoins()

    const waiting = await openCoin(0)

    expect(waiting.querySelector('h2')?.textContent).toBe('0.0003')
    expect(waiting.querySelector('h2 + span')?.textContent).toBe('Pending')
    expect(waiting.querySelector('[data-testid="coin-sheet-locked"]')).toBeNull()
    expect(waiting.textContent).not.toContain('Status')

    await click(buttonNamed('Protected 1'))

    const kept = await openCoin(0)

    expect(kept.querySelector('h2 + span')?.textContent).toBe('Protected')
    expect(kept.querySelector('p')).toBeNull()
    expect([...kept.querySelectorAll('dt')].map((name) => name.textContent)).toEqual([
      'Address',
      'Outpoint',
      'Inscriptions',
      'Label',
    ])
  })

  it('says when another spend path can move a coin in a line of its own, whole', async () => {
    appState.value = walletState({
      utxos: [{ ...coin, opensIn: { kind: 'blocks', blocks: 9 }, openingDue: true }],
    })
    await showCoinsTab()

    const sheet = await openCoin(0)

    expect(sheet.querySelector('p')?.textContent).toBe(
      'Another spend path can move this coin at block 109 (in 9 blocks).',
    )
    expect(sheet.querySelectorAll('p')[1]?.textContent).toBe('about 90 minutes')
    expect(sheet.querySelector('h2 + span')).toBeNull()
  })

  it('lists the inscriptions ord reports on a coin, and opens one', async () => {
    await showCoins()
    await click(buttonNamed('Protected 1'))

    const sheet = await openCoin(0)

    expect(sheet.textContent).toContain('#41')
    expect(sheet.textContent).toContain('ffffffff…')
    expect(sheet.textContent).toContain('21 more inscriptions not shown')
    expect(buttonNamed('Lock coin')).toBeUndefined()

    await click(buttonNamed('#41'))

    expect(currentScreen.value).toEqual({ name: 'inscription', inscriptionId: 'firsti0' })
  })

  it('shows the label the user gave a coin', async () => {
    await showCoins({ [coin.outpoint]: 'From the exchange' })

    expect(rows()[1]?.querySelector('[data-testid="coin-label"]')?.textContent).toBe(
      'From the exchange',
    )
    expect(rows()[0]?.querySelector('[data-testid="coin-label"]')).toBeNull()
  })
})

describe("Home's tabs", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState({ utxos: [coin] })
    serve(() => 'hold')
  })

  afterEach(async () => {
    await show(null)
  })

  it('open again on the tab Home showed last', async () => {
    const selectedTab = () =>
      screen().querySelector('[role="tab"][aria-selected="true"]')?.textContent

    await show(h(HomeScreen, {}))

    expect(selectedTab()).toBe('Activity')

    await click(buttonNamed('Coins'))
    await show(null)
    await show(h(HomeScreen, {}))

    expect(selectedTab()).toBe('Coins')
  })
})

describe('combining coins', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    resetTo({ name: 'home' })
    coinLane.value = 'payment'
  })

  afterEach(async () => {
    await show(null)
    appState.value = null
  })

  it('offers to combine two or more plain payment coins', async () => {
    const second = snapshotUtxo({ outpoint: `${'b'.repeat(64)}:0` })
    const inscribed = snapshotUtxo({
      outpoint: `${'c'.repeat(64)}:0`,
      inscriptionCount: 1,
      plain: false,
    })

    serve(() => 'hold')
    appState.value = walletState({ utxos: [coin, inscribed] })
    await showCoinsTab()

    expect(buttonNamed('Combine coins')).toBeUndefined()

    appState.value = walletState({ utxos: [coin, second, inscribed] })
    await settle()
    await click(buttonNamed('Combine coins'))

    expect(currentScreen.value).toEqual({ name: 'consolidate' })
  })
})
