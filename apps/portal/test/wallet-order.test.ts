import { describe, expect, it } from 'vitest'
import type { CoinTotals } from '../src/spend/spending'
import type { SummaryState } from '../src/ui/use-wallet-summaries'
import { awaitsAction, awaitsSignature, matchesName, walletsInOrder } from '../src/ui/wallet-order'

const totals: CoinTotals = {
  total: 0n,
  available: 0n,
  protected: 0n,
  pending: 0n,
  coinCount: 0,
  inscriptionCount: 0,
}

function read(waitingOnYou: number, ready: number): SummaryState {
  return { kind: 'read', summary: { kind: 'read', totals, waitingOnYou, ready } }
}

function wallet(name: string) {
  return { name, secret: name }
}

describe('walletsInOrder', () => {
  it('puts the wallets the account can act on first, and each group by name', () => {
    const wallets = ['Treasury', 'payroll', 'Vault 10', 'Vault 2', 'Grants', 'Archive'].map(wallet)
    const summaries = new Map<string, SummaryState>([
      ['Treasury', read(1, 0)],
      ['payroll', read(0, 0)],
      ['Vault 10', read(0, 0)],
      ['Vault 2', read(0, 0)],
      ['Grants', read(0, 2)],
      ['Archive', { kind: 'reading' }],
    ])
    const { first, rest } = walletsInOrder(wallets, summaries)

    expect(first.map(({ name }) => name)).toEqual(['Grants', 'Treasury'])
    expect(rest.map(({ name }) => name)).toEqual(['Archive', 'payroll', 'Vault 2', 'Vault 10'])
  })

  it('keeps a wallet nothing was read of among the rest', () => {
    const { first, rest } = walletsInOrder([wallet('Unread')], new Map())

    expect(first).toEqual([])
    expect(rest.map(({ name }) => name)).toEqual(['Unread'])
  })
})

describe('what a wallet waits on', () => {
  it('counts a signature only for a wallet read with one waiting on the account', () => {
    expect(awaitsSignature(read(1, 0))).toBe(true)
    expect(awaitsSignature(read(0, 3))).toBe(false)
    expect(awaitsSignature({ kind: 'reading' })).toBe(false)
    expect(awaitsSignature({ kind: 'failed', message: 'No answer' })).toBe(false)
    expect(awaitsSignature(undefined)).toBe(false)
    expect(awaitsSignature({ kind: 'read', summary: { kind: 'keys', filled: 1, slots: 3 } })).toBe(
      false,
    )
  })

  it('counts a proposal ready to broadcast as something to act on', () => {
    expect(awaitsAction(read(0, 1))).toBe(true)
    expect(awaitsAction(read(1, 0))).toBe(true)
    expect(awaitsAction(read(0, 0))).toBe(false)
  })
})

describe('matchesName', () => {
  it('finds a name by any part of it, whatever its case', () => {
    expect(matchesName('Family Vault', 'vau')).toBe(true)
    expect(matchesName('Family Vault', '  FAMILY ')).toBe(true)
    expect(matchesName('Family Vault', '')).toBe(true)
    expect(matchesName('Family Vault', 'treasury')).toBe(false)
  })
})
