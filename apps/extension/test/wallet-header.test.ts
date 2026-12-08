import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { SendPreview } from '../src/shared/wallet-types'
import { CollectionScreen } from '../src/ui/pages/popup/collection-screen'
import { InscriptionScreen } from '../src/ui/pages/popup/inscription-screen'
import { PaymentAddressesScreen } from '../src/ui/pages/popup/payment-addresses-screen'
import { ProtectedAddressesScreen } from '../src/ui/pages/popup/protected-addresses-screen'
import { ReceiveScreen } from '../src/ui/pages/popup/receive-screen'
import { BumpScreen } from '../src/ui/pages/popup/send/bump-screen'
import { ConsolidateScreen } from '../src/ui/pages/popup/send/consolidate-screen'
import { RefreshScreen } from '../src/ui/pages/popup/send/refresh-screen'
import { ReviewScreen } from '../src/ui/pages/popup/send/review-screen'
import { SendInscriptionScreen } from '../src/ui/pages/popup/send/send-inscription-screen'
import { SendScreen } from '../src/ui/pages/popup/send/send-screen'
import { SentScreen } from '../src/ui/pages/popup/send/sent-screen'
import { SettingsScreen } from '../src/ui/pages/popup/settings-screen'
import { RecoveryPhraseScreen } from '../src/ui/pages/popup/wallets/recovery-phrase-screen'
import { ScanAddressesScreen } from '../src/ui/pages/popup/wallets/scan-addresses-screen'
import { WalletDetailsScreen } from '../src/ui/pages/popup/wallets/wallet-details-screen'
import { WalletsScreen } from '../src/ui/pages/popup/wallets/wallets-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { currentScreen, goBack, navigate, resetTo } from '../src/ui/stores/navigation'
import {
  buttonLabelled,
  click,
  menuItemNamed,
  regtestRecipient,
  screen,
  serve,
  settle,
  show,
  snapshotInscription,
  walletState,
} from './popup-render'

const preview: SendPreview = {
  planId: 'plan',
  kind: 'bitcoin',
  picked: false,
  recipient: regtestRecipient,
  amount: '10000',
  fee: '141',
  feeRate: 1,
  virtualSize: 141,
  leaving: '10141',
  spendPath: null,
  inputs: [],
  outputs: [],
  warnings: [],
  recipientCheck: { kind: 'first-time' },
  needsRecipientCheck: false,
  bump: null,
}

const receiveAddresses = {
  ordinals: 'bcrt1pordinals',
  ordinalsIndex: 0,
  ordinalsAddresses: [{ index: 0, address: 'bcrt1pordinals', removable: false }],
  ordinalsChain: true,
  payment: 'bcrt1qpayment',
  paymentIndex: 0,
  paymentAddresses: [{ index: 0, address: 'bcrt1qpayment', used: false }],
}

function headerBar(): Element | null {
  return screen().querySelector('[data-testid="wallet-header"]')
}

function headerButtonLabels(): string[] {
  return [...(headerBar()?.querySelectorAll('button[aria-label]') ?? [])].map(
    (button) => button.getAttribute('aria-label') ?? '',
  )
}

beforeEach(() => {
  fakeBrowser.reset()
  localStorage.clear()
  resetSyncTracking()
  resetTo({ name: 'home' })

  const state = walletState({ inscriptions: [snapshotInscription()] })

  appState.value = {
    ...state,
    wallets: state.wallets.map((wallet) => ({ ...wallet, name: 'Hot', fingerprint: '73c5da0a' })),
  }
  serve((request) => {
    if (request.operation === 'wallet.receiveAddresses') {
      return { ok: true, result: receiveAddresses }
    }
    if (request.operation === 'wallet.cachedTotals') return { ok: true, result: {} }

    return 'hold'
  })
})

afterEach(async () => {
  await show(null)
  resetTo({ name: 'home' })
})

describe('the pinned wallet header across extension screens', () => {
  it('shows the full header without a duplicate Copy address menu on Receive and its address pages', async () => {
    navigate({ name: 'receive' })
    await show(h(ReceiveScreen, {}))
    await settle()

    expect(headerBar()?.textContent).toContain('Hot')
    expect(headerBar()?.querySelector('button')?.getAttribute('title')).toBe('Hot (73c5da0a)')
    expect(headerButtonLabels()).toEqual(['Lock', 'More'])
    expect(screen().querySelectorAll('button[aria-label="Copy address"]')).toHaveLength(0)

    await click(headerBar()?.querySelector('button') ?? undefined)
    expect(currentScreen.value).toEqual({ name: 'wallets' })

    goBack()
    expect(currentScreen.value).toEqual({ name: 'receive' })

    await show(
      h(PaymentAddressesScreen, {
        addresses: [{ index: 0, address: 'bcrt1qpayment', used: false }],
        shown: 0,
        fresh: 0,
        utxos: [],
        onShow: () => undefined,
        onBack: () => undefined,
      }),
    )
    expect(headerBar()?.textContent).toContain('Hot')
    expect(headerButtonLabels()).toEqual(['Lock', 'More'])

    await show(
      h(ProtectedAddressesScreen, {
        addresses: [{ index: 0, address: 'bcrt1pordinals', removable: false }],
        shown: 0,
        primary: 0,
        utxos: [],
        adding: false,
        waiting: false,
        problem: null,
        onShow: () => undefined,
        onMakePrimary: () => undefined,
        onRemove: () => undefined,
        onAdd: () => undefined,
        onBack: () => undefined,
      }),
    )
    expect(headerBar()?.textContent).toContain('Hot')
    expect(headerButtonLabels()).toEqual(['Lock', 'More'])
  })

  it('shows the full header with the Copy address menu on Send, bump, refresh, inscription and collection screens', async () => {
    const inscriptionId = snapshotInscription().id
    const screens = [
      h(SendScreen, {}),
      h(SendInscriptionScreen, { inscriptionId, preset: null }),
      h(BumpScreen, { kind: 'speed-up', txid: 'aa'.repeat(32) }),
      h(ConsolidateScreen, {}),
      h(RefreshScreen, { pathIndex: 0 }),
      h(InscriptionScreen, { inscriptionId }),
      h(CollectionScreen, { slug: 'punks' }),
    ]

    for (const view of screens) {
      await show(view)
      expect(headerBar()?.textContent).toContain('Hot')
      expect(headerButtonLabels()).toEqual(['Copy address', 'Lock', 'More'])
      // The closed Copy address menu leaves no Loading status in the page.
      expect(screen().querySelector('[role="status"]')?.textContent).not.toBe('Loading')
    }
  })

  it('shows a minimal non-interactive wallet header on Review and Sent', async () => {
    for (const view of [
      h(ReviewScreen, { preview }),
      h(SentScreen, { txid: 'bb'.repeat(32), title: 'Bitcoin sent' }),
    ]) {
      await show(view)
      expect(headerBar()?.textContent).toContain('Hot')
      expect(headerBar()?.querySelectorAll('button')).toHaveLength(0)
      expect(buttonLabelled('Lock')).toBeUndefined()
      expect(buttonLabelled('More')).toBeUndefined()
    }
  })

  it('leaves the wallet header off Wallets, Settings, Wallet details and Recovery phrase', async () => {
    const walletId = appState.value?.wallets[0]?.id ?? 'wallet'

    for (const view of [
      h(WalletsScreen, {}),
      h(SettingsScreen, {}),
      h(WalletDetailsScreen, { walletId }),
      h(RecoveryPhraseScreen, { walletId }),
    ]) {
      await show(view)
      expect(headerBar()).toBeNull()
    }
  })

  it('offers Scan more addresses in the More menu only for seed wallets outside that screen', async () => {
    await show(h(SendScreen, {}))
    expect(menuItemNamed('More', 'Scan more addresses')).toBeDefined()

    navigate({ name: 'scan-addresses' })
    await show(h(ScanAddressesScreen, {}))
    expect(headerButtonLabels()).toEqual(['Lock', 'More'])
    expect(menuItemNamed('More', 'Scan more addresses')).toBeUndefined()

    resetTo({ name: 'home' })
    const state = appState.value
    if (!state) throw new Error('No app state')
    appState.value = {
      ...state,
      wallets: state.wallets.map((wallet) => ({ ...wallet, kind: 'ledger' })),
    }
    await show(h(SendScreen, {}))
    expect(menuItemNamed('More', 'Scan more addresses')).toBeUndefined()
  })
})
