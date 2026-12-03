import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { ApprovalOutput, ApprovalView } from '../src/shared/approval-types'
import { firstOutputCount } from '../src/ui/hooks/first-rows'
import type { ApprovalActions } from '../src/ui/pages/approve/approval-app'
import { BroadcastApproval } from '../src/ui/pages/approve/broadcast-approval'
import { TransactionApproval } from '../src/ui/pages/approve/transaction-approval'
import { WalletApproval } from '../src/ui/pages/approve/wallet-approval'
import { buttonNamed, click, noticesIn, positionOf, screen, serve, show } from './popup-render'

const recipient = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'
const outputCount = firstOutputCount + 40
const actions: ApprovalActions = {
  approve: async () => undefined,
  reject: async () => undefined,
  rejectAndPause: null,
}

function outputRows(): Element[] {
  return [...screen().querySelectorAll('ul li')]
}

beforeEach(() => {
  fakeBrowser.reset()
  serve(() => 'hold')
})

afterEach(async () => {
  await show(null)
})

// A site picks how many outputs its transaction has, so a window draws the first of them, after
// what the transaction costs and every warning.
describe('a window listing outputs a site sized', () => {
  it("says a broadcast spends the wallet's coins before the outputs, and draws the first", async () => {
    const view: Extract<ApprovalView, { kind: 'broadcast' }> = {
      kind: 'broadcast',
      origin: 'https://site.example',
      network: 'regtest',
      walletId: 'first',
      walletName: 'first',
      txid: 'ab'.repeat(32),
      outputs: Array.from({ length: outputCount }, () => ({
        address: recipient,
        script: null,
        value: '546',
        own: null,
      })),
      spendsOwn: true,
      problem: null,
    }

    await show(h(BroadcastApproval, { view, actions }))

    const [warning] = noticesIn(screen())

    expect(warning?.textContent).toBe('It spends coins of first.')
    expect(positionOf(warning)).toBeLessThan(positionOf(outputRows()[0]))
    expect(outputRows()).toHaveLength(firstOutputCount)

    await click(buttonNamed(`Show all ${outputCount}`))

    expect(outputRows()).toHaveLength(outputCount)
  })

  it("shows a miniscript transaction's cost and warnings before the outputs, and draws the first", async () => {
    const outputs: ApprovalOutput[] = Array.from({ length: outputCount }, () => ({
      address: recipient,
      value: '546',
      kind: 'recipient',
      returns: 'ordinals',
    }))
    const view: Extract<ApprovalView, { kind: 'miniscript-transaction' }> = {
      kind: 'miniscript-transaction',
      origin: 'https://portal.example',
      network: 'regtest',
      txid: 'cd'.repeat(32),
      problem: null,
      transaction: {
        walletName: 'Vault',
        seedName: 'first',
        parentWalletId: 'first',
        keys: [{ position: 0, expression: 'key', name: 'Key A' }],
        path: { signers: [{ threshold: 1, keys: [0] }], older: 144, after: null, hashLocks: 0 },
        signingKeys: [0],
        contactWarnings: [],
        outputs,
        fee: '200',
        feeRate: 1,
        leaving: '1200',
        inscriptions: [],
        inscriptionCount: 0,
        earlier: [{ txid: 'ef'.repeat(32), leaving: '900' }],
        replaces: ['12'.repeat(32)],
        drops: ['34'.repeat(32)],
      },
    }

    await show(h(TransactionApproval, { view, actions }))

    const firstOutput = positionOf(outputRows()[0])
    const before = noticesIn(screen()).filter((notice) => positionOf(notice) < firstOutput)

    expect(positionOf(screen().querySelector('[data-testid="approval-leaving"]'))).toBeLessThan(
      firstOutput,
    )
    expect(before.map((notice) => notice.textContent?.split(/[ .:]/)[0])).toEqual([
      'Replaces',
      'Also',
      'You',
      'This',
      'Pays',
    ])
    expect(outputRows()).toHaveLength(firstOutputCount)

    await click(buttonNamed(`Show all ${outputCount}`))

    expect(outputRows()).toHaveLength(outputCount)
  })
})

// Whoever writes a wallet picks how many keys and paths it has.
describe('a wallet to add', () => {
  it('warns of a key that spends alone and a path this Saffron completes alone before the keys', async () => {
    const view: Extract<ApprovalView, { kind: 'miniscript-wallet' }> = {
      kind: 'miniscript-wallet',
      origin: 'https://portal.example',
      network: 'regtest',
      name: 'Vault',
      existing: false,
      movesFrom: null,
      backupDownload: null,
      parents: [{ walletId: 'first', name: 'first', localKeys: [0, 1] }],
      keys: Array.from({ length: 20 }, (_, position) => ({
        position,
        expression: `key${position}`,
        name: `Key${position}`,
      })),
      heldKeys: [0, 1],
      paths: Array.from({ length: 32 }, (_, index) => ({
        signers: [{ threshold: 2, keys: [0, 1] }],
        older: 1_000 + index,
        after: null,
        hashLocks: 0,
      })),
      heldPaths: [0],
      soloKeys: [{ position: 19, paths: [{ older: 1, after: null, hashLocks: 0 }] }],
      addresses: { ordinals: recipient, payment: recipient },
      problem: null,
    }

    await show(h(WalletApproval, { view, actions }))

    const firstKey = positionOf(screen().querySelector('[data-testid="review-key"]'))
    const before = noticesIn(screen()).filter((notice) => positionOf(notice) < firstKey)

    expect(before.map((notice) => notice.textContent)).toEqual([
      "This Saffron doesn't hold the key named Key19, which can spend alone 1 block after each coin confirms.",
      expect.stringContaining('This Saffron alone can spend along: Key0 (yours) and Key1 (yours)'),
    ])
  })
})
