import { shortTransactionId, transactionUrl } from '@saffron/ui'
import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { ApprovalView } from '../src/shared/approval-types'
import { shortOutpoint } from '../src/shared/outpoint'
import { formatDateTime } from '../src/ui/format/time'
import { TransactionApproval } from '../src/ui/pages/approve/transaction-approval'
import { ActivityTab } from '../src/ui/pages/popup/home/activity-tab'
import { InscriptionScreen } from '../src/ui/pages/popup/inscription-screen'
import { SentScreen } from '../src/ui/pages/popup/send/sent-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { currentScreen, resetTo } from '../src/ui/stores/navigation'
import {
  click,
  screen,
  serve,
  show,
  snapshotInscription,
  stubDialog,
  walletState,
} from './popup-render'

const txid = `0123abcd${'5'.repeat(48)}89ef4567`
const earlierTxid = `fedc9876${'6'.repeat(48)}3210aaaa`

// A sheet's facts as it lists them: each one's name, then its value.
function factsOf(sheet: Element | null): (string | null)[][] {
  return [...(sheet?.querySelectorAll('dl > div') ?? [])].map((fact) => [
    fact.querySelector('dt')?.textContent ?? null,
    fact.querySelector('dd')?.textContent ?? null,
  ])
}

beforeEach(() => {
  fakeBrowser.reset()
  resetSyncTracking()
  serve(() => 'hold')
})

afterEach(async () => {
  await show(null)
  appState.value = null
  resetTo({ name: 'home' })
})

describe('transaction IDs and outpoints', () => {
  it('name an activity entry by its confirmations, and by its short ID in its sheet', async () => {
    appState.value = walletState({
      network: 'mainnet',
      activity: [
        {
          txid,
          netValue: '5000',
          confirmations: 3,
          blockHeight: null,
          blockTime: null,
          bump: null,
        },
      ],
    })
    await show(h(ActivityTab, {}))
    stubDialog()

    const row = screen().querySelector(`[data-testid="activity-${txid}"]`)

    expect(row?.textContent).toContain('Received')
    expect(row?.textContent).toContain('3 confirmations')
    expect(row?.textContent).toContain('+0.00005')
    expect(row?.textContent).not.toContain(shortTransactionId(txid))

    await click(row ?? undefined)

    const sheet = screen().querySelector('dialog')
    const named = sheet?.querySelector(`[title="${txid}"]`)

    expect(sheet?.open).toBe(true)
    expect(sheet?.getAttribute('aria-label')).toBe('Received')
    expect(named?.textContent).toBe(shortTransactionId(txid))
    expect(named?.querySelector('a')?.getAttribute('href')).toBe(transactionUrl('mainnet', txid))
    expect(named?.querySelector('svg')).toBeNull()
    expect(
      sheet?.querySelector('a[aria-label="Open on mempool.space"]')?.getAttribute('href'),
    ).toBe(transactionUrl('mainnet', txid))
    expect(sheet?.querySelector('[aria-label="Copy transaction ID"]')).not.toBeNull()
    expect(factsOf(sheet)).toEqual([
      ['Confirmations', '3'],
      ['Transaction', shortTransactionId(txid)],
    ])
    expect(sheet?.querySelector('[data-testid="activity-fee-rate"]')).toBeNull()
  })

  it("show a confirmed entry's age on its row, and its block height, confirmations and time on separate rows in its sheet", async () => {
    const blockTime = Math.floor(Date.now() / 1000) - 2 * 60 * 60

    appState.value = walletState({
      activity: [
        { txid, netValue: '-5000', confirmations: 12, blockHeight: 891_420, blockTime, bump: null },
      ],
    })
    await show(h(ActivityTab, {}))
    stubDialog()

    const row = screen().querySelector(`[data-testid="activity-${txid}"]`)

    expect(row?.querySelector('[data-testid="activity-when"]')?.textContent).toBe('2h')
    expect(row?.textContent).toContain('\u22120.00005')

    await click(row ?? undefined)

    const sheet = screen().querySelector('dialog')

    expect(sheet?.getAttribute('aria-label')).toBe('Sent')
    expect(factsOf(sheet)).toEqual([
      ['Block', '891,420'],
      ['Confirmations', '12'],
      ['Time', formatDateTime(blockTime)],
      ['Transaction', shortTransactionId(txid)],
    ])
    expect(sheet?.querySelector(`[title="${txid}"] a`)).toBeNull()
    expect(sheet?.querySelector('a[aria-label="Open on mempool.space"]')).toBeNull()
  })

  it('omit the Time row when a confirmed entry has a block height but no timestamp yet', async () => {
    appState.value = walletState({
      activity: [
        {
          txid,
          netValue: '5000',
          confirmations: 1,
          blockHeight: 891_421,
          blockTime: null,
          bump: null,
        },
      ],
    })
    await show(h(ActivityTab, {}))
    stubDialog()
    await click(screen().querySelector(`[data-testid="activity-${txid}"]`) ?? undefined)

    expect(factsOf(screen().querySelector('dialog'))).toEqual([
      ['Block', '891,421'],
      ['Confirmations', '1'],
      ['Transaction', shortTransactionId(txid)],
    ])
  })

  it('offer to speed up or cancel a pending send Saffron built', async () => {
    appState.value = walletState({
      activity: [
        {
          txid,
          netValue: '-5000',
          confirmations: 0,
          blockHeight: null,
          blockTime: null,
          bump: { feeRate: 1.5, withParent: false, speedUp: 'speed-up', cancellable: true },
        },
      ],
    })
    await show(h(ActivityTab, {}))
    stubDialog()

    await click(screen().querySelector(`[data-testid="activity-${txid}"]`) ?? undefined)

    const sheet = screen().querySelector('dialog')

    expect(factsOf(sheet)).toEqual([
      ['Status', 'Pending'],
      ['Fee rate', '1.5 sat/vB'],
      ['Transaction', shortTransactionId(txid)],
    ])
    expect(sheet?.querySelector('[data-testid="activity-fee-rate"]')?.textContent).toBe(
      '1.5 sat/vB',
    )
    expect(sheet?.querySelector('[data-testid="activity-bump-note"]')?.textContent).toBe(
      'A higher fee gets this send into a block sooner.',
    )

    const speedUp = [...screen().querySelectorAll('dialog button')].find(
      (button) => button.textContent === 'Speed up',
    )

    await click(speedUp)

    expect(currentScreen.value).toEqual({ name: 'bump', kind: 'speed-up', txid })
  })

  it('note when a pending child fee rate covers its waiting parent too', async () => {
    appState.value = walletState({
      activity: [
        {
          txid,
          netValue: '-5000',
          confirmations: 0,
          blockHeight: null,
          blockTime: null,
          bump: { feeRate: 4.5, withParent: true, speedUp: 'speed-up', cancellable: false },
        },
      ],
    })
    await show(h(ActivityTab, {}))
    stubDialog()
    await click(screen().querySelector(`[data-testid="activity-${txid}"]`) ?? undefined)

    const sheet = screen().querySelector('dialog')

    expect(sheet?.querySelector('[data-testid="activity-fee-rate"]')?.textContent).toBe(
      '4.5 sat/vB',
    )
    expect(sheet?.querySelector('[data-testid="activity-bump-note"]')?.textContent).toBe(
      'Includes the transaction it pays for. A higher fee gets them into a block sooner.',
    )
  })

  it('offer to speed up a pending transaction that pays the wallet with a child', async () => {
    appState.value = walletState({
      activity: [
        {
          txid,
          netValue: '9000',
          confirmations: 0,
          blockHeight: null,
          blockTime: null,
          bump: { feeRate: 1, withParent: false, speedUp: 'child', cancellable: false },
        },
      ],
    })
    await show(h(ActivityTab, {}))
    stubDialog()
    await click(screen().querySelector(`[data-testid="activity-${txid}"]`) ?? undefined)

    const buttons = [
      ...screen().querySelectorAll('dialog button:not([aria-label="Copy transaction ID"])'),
    ]

    expect(buttons.map((button) => button.textContent)).toEqual(['Speed up'])

    await click(buttons[0])

    expect(currentScreen.value).toEqual({ name: 'bump', kind: 'child', txid })
  })

  it('close an open sheet once its transaction leaves Activity', async () => {
    appState.value = walletState({
      activity: [
        {
          txid,
          netValue: '-5000',
          confirmations: 0,
          blockHeight: null,
          blockTime: null,
          bump: null,
        },
      ],
    })
    await show(h(ActivityTab, {}))
    stubDialog()
    await click(screen().querySelector(`[data-testid="activity-${txid}"]`) ?? undefined)

    expect(screen().querySelector('dialog')?.open).toBe(true)
    expect(factsOf(screen().querySelector('dialog'))).toEqual([
      ['Status', 'Pending'],
      ['Transaction', shortTransactionId(txid)],
    ])

    await act(() => {
      appState.value = walletState({
        activity: [
          {
            txid: earlierTxid,
            netValue: '-5000',
            confirmations: 1,
            blockHeight: 100,
            blockTime: null,
            bump: null,
          },
        ],
      })
    })

    expect(screen().querySelector('dialog')?.open).toBe(false)
  })

  it('show a sent transaction whole, in groups of four', async () => {
    await show(h(SentScreen, { txid, title: 'Bitcoin sent' }))

    const sent = screen().querySelector('[data-testid="sent-txid"]')

    expect(sent?.textContent).toBe(txid)
    expect(sent?.children[0]?.textContent).toBe('0123')
  })

  it("name an approval's earlier transaction by its short ID", async () => {
    const view: Extract<ApprovalView, { kind: 'miniscript-transaction' }> = {
      kind: 'miniscript-transaction',
      origin: 'https://portal.example',
      network: 'regtest',
      txid,
      problem: null,
      transaction: {
        walletName: 'Vault',
        seedName: 'first',
        parentWalletId: 'first',
        keys: [{ position: 0, expression: 'key', name: 'Key A' }],
        path: { signers: [{ threshold: 1, keys: [0] }], older: null, after: null, hashLocks: 0 },
        signingKeys: [0],
        contactWarnings: [],
        outputs: [],
        fee: '200',
        feeRate: 1,
        leaving: '1200',
        inscriptions: [],
        inscriptionCount: 0,
        earlier: [{ txid: earlierTxid, leaving: '900' }],
        replaces: [],
        drops: [],
      },
    }
    const actions = {
      approve: async () => undefined,
      reject: async () => undefined,
      rejectAndPause: null,
    }

    await show(h(TransactionApproval, { view, actions }))

    expect(screen().textContent).toContain(`You signed ${shortTransactionId(earlierTxid)},`)
    expect(screen().querySelector('[data-testid="approval-txid"]')?.textContent).toBe(txid)
  })

  it("name an inscription's output like coin rows do", async () => {
    const inscription = snapshotInscription({ outpoint: `${txid}:2` })

    appState.value = walletState({ inscriptions: [inscription] })
    await show(h(InscriptionScreen, { inscriptionId: inscription.id }))

    expect(screen().textContent).toContain(shortOutpoint(inscription.outpoint))
  })
})
