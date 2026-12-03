import { InsufficientFundsError, type TransactionPlan, type WalletUtxo } from '@saffron/core'
import { describe, expect, it } from 'vitest'
import { preferCleanCoins } from '../src/background/services/coin-preference'

const clean = {
  txid: 'a'.repeat(64),
  vout: 0,
  indexed: true,
  inscriptions: [],
  inscriptionCount: 0,
} as unknown as WalletUtxo
const inscribed = {
  txid: 'b'.repeat(64),
  vout: 0,
  indexed: true,
  inscriptions: ['i0'],
  inscriptionCount: 1,
} as unknown as WalletUtxo

function planOf(candidates: WalletUtxo[]): TransactionPlan {
  return { inputs: candidates } as TransactionPlan
}

function coveredBy(count: number) {
  return (candidates: WalletUtxo[]) => {
    if (candidates.length < count) throw new InsufficientFundsError(2_000n, 1_000n)

    return planOf(candidates)
  }
}

describe('coin preference', () => {
  it('leaves inscribed payment coins out when clean coins cover the send', () => {
    expect(preferCleanCoins([inscribed, clean], planOf).inputs).toEqual([clean])
  })

  it('falls back to every spendable coin when clean coins fall short', () => {
    expect(preferCleanCoins([clean, inscribed], coveredBy(2)).inputs).toEqual([clean, inscribed])
  })

  it('does not hide other build errors', () => {
    expect(() =>
      preferCleanCoins([clean, inscribed], () => {
        throw new Error('bad recipient')
      }),
    ).toThrow('bad recipient')
  })
})
