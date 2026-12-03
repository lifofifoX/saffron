import { h } from 'preact'
import { afterEach, describe, expect, it } from 'vitest'
import type { ApprovalView } from '../src/shared/approval-types'
import type { ApprovalActions } from '../src/ui/pages/approve/approval-app'
import { KeyProofApproval } from '../src/ui/pages/approve/key-proof-approval'
import { SetUpApproval } from '../src/ui/pages/approve/set-up-approval'
import { TransactionApproval } from '../src/ui/pages/approve/transaction-approval'
import { WalletApproval } from '../src/ui/pages/approve/wallet-approval'
import { screen, show } from './popup-render'

const actions: ApprovalActions = {
  approve: async () => undefined,
  reject: async () => undefined,
  rejectAndPause: null,
}
const address = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'

afterEach(async () => {
  await show(null)
})

// A build runs one network, so no window says which: a request for another is refused before one.
describe('a miniscript approval window', () => {
  it('adds a wallet without naming a network', async () => {
    const view: Extract<ApprovalView, { kind: 'miniscript-wallet' }> = {
      kind: 'miniscript-wallet',
      origin: 'https://portal.example',
      network: 'regtest',
      name: 'Vault',
      existing: false,
      movesFrom: null,
      backupDownload: null,
      parents: [{ walletId: 'first', name: 'first', localKeys: [0] }],
      keys: [{ position: 0, expression: 'key0', name: 'Key0' }],
      heldKeys: [0],
      paths: [{ signers: [{ threshold: 1, keys: [0] }], older: null, after: null, hashLocks: 0 }],
      heldPaths: [0],
      soloKeys: [],
      addresses: { ordinals: address, payment: address },
      problem: null,
    }

    await show(h(WalletApproval, { view, actions }))

    expect(screen().textContent).toContain('asks Saffron to add Vault, a miniscript wallet')
    expect(screen().textContent).not.toMatch(/regtest|mainnet/i)
  })

  it('confirms a key without naming a network', async () => {
    const view: Extract<ApprovalView, { kind: 'miniscript-proof' }> = {
      kind: 'miniscript-proof',
      origin: 'https://portal.example',
      network: 'regtest',
      key: 'key0',
      slot: 0,
      statement: 'I hold this key',
      seed: { walletId: 'hot', name: 'Hot' },
      problem: null,
    }

    await show(h(KeyProofApproval, { view, actions }))

    expect(screen().textContent).toContain(
      'Proves to cosigners at this portal that you hold this key',
    )
    expect(screen().querySelector('[data-testid="approval-key"]')?.textContent).toBe('key0')
    expect(screen().querySelector('[data-testid="approval-statement"]')?.textContent).toBe(
      'I hold this key',
    )
    expect(screen().textContent).toContain('Hot')
    expect(screen().textContent).not.toMatch(/regtest|mainnet/i)
  })

  it('shares a wallet in the portal without naming a network', async () => {
    const view: Extract<ApprovalView, { kind: 'portal-set-up' }> = {
      kind: 'portal-set-up',
      origin: 'https://portal.example',
      wallet: { walletId: 'vault', name: 'Vault', network: 'regtest' },
      problem: null,
    }

    await show(h(SetUpApproval, { view, actions }))

    expect(screen().querySelector('[data-testid="approval-wallet-name"]')?.textContent).toBe(
      'Vault',
    )
    expect(screen().querySelector('[data-testid="set-up-disclosure"]')?.textContent).toContain(
      'Saffron confirms your key there.',
    )
    expect(screen().textContent).not.toMatch(/regtest|mainnet/i)
  })

  it('says a transaction it cannot show is one to sign, without naming a network', async () => {
    const view: Extract<ApprovalView, { kind: 'miniscript-transaction' }> = {
      kind: 'miniscript-transaction',
      origin: 'https://portal.example',
      network: 'regtest',
      txid: 'cd'.repeat(32),
      transaction: null,
      problem: 'Unlock Saffron to see this transaction.',
    }

    await show(h(TransactionApproval, { view, actions }))

    expect(screen().textContent).toContain('asks Saffron to sign a transaction from a miniscript')
    expect(screen().textContent).not.toMatch(/regtest|mainnet/i)
  })
})
