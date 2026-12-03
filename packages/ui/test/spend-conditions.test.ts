import { relativeTimeFlag } from '@saffron/core'
import { describe, expect, it } from 'vitest'
import {
  describeCoinOpening,
  describeConditions,
  describeMissingSigners,
  describeOpeningCoins,
  describeOpeningEstimate,
  describeOtherSigners,
  describeTimelock,
} from '../src'
import { describeHashLock } from '../src/format/spend-conditions'

describe('describeTimelock', () => {
  it('words relative locks in blocks or roughly in time', () => {
    expect(describeTimelock({ older: 1, after: null })).toBe('1 block after each coin confirms')
    expect(describeTimelock({ older: 4_320, after: null })).toBe(
      '4,320 blocks after each coin confirms',
    )
    expect(describeTimelock({ older: relativeTimeFlag + 5_063, after: null })).toBe(
      'about 30 days after each coin confirms',
    )
    expect(describeTimelock({ older: relativeTimeFlag + 7, after: null })).toBe(
      'about 1 hour after each coin confirms',
    )
    expect(describeTimelock({ older: relativeTimeFlag + 1, after: null })).toBe(
      'about 9 minutes after each coin confirms',
    )
  })

  it('words absolute locks as a block or a UTC date', () => {
    expect(describeTimelock({ older: null, after: 900_000 })).toBe('after block 900,000')
    expect(describeTimelock({ older: null, after: 1_803_902_400 })).toBe(
      'after 1 March 2027, 12:00 UTC',
    )
    expect(describeTimelock({ older: null, after: null })).toBeNull()
  })

  it('joins signers, locks and secrets', () => {
    expect(
      describeConditions(
        {
          signers: [{ threshold: 2, keys: [0, 1, 2] }],
          older: 144,
          after: 1_803_902_400,
          hashLocks: 1,
        },
        (key) => `Key ${key + 1}`,
      ),
    ).toBe(
      'Any 2 of Key 1, Key 2 and Key 3, 144 blocks after each coin confirms, after 1 March 2027, 12:00 UTC, with a secret',
    )
  })

  it('writes a hash lock as miniscript does, with the ends of its digest', () => {
    expect(describeHashLock({ kind: 'hash256', digest: `0123abcd${'0'.repeat(52)}89ef` })).toBe(
      'hash256(0123abcd…89ef)',
    )
  })
})

describe('opening coins', () => {
  it('says how much another path can move, and when', () => {
    expect(describeOpeningCoins(30_000_000n, 2, { kind: 'time', seconds: 12 * 86_400 })).toBe(
      '0.3 BTC in 2 coins can move along another spend path in about 12 days.',
    )
    expect(describeOpeningCoins(30_000_000n, 2, { kind: 'blocks', blocks: 144 }, 891_420)).toBe(
      '0.3 BTC in 2 coins can move along another spend path at block 891,564 (in 144 blocks).',
    )
    expect(describeOpeningCoins(10_000n, 1, { kind: 'blocks', blocks: 0 }, 891_420)).toBe(
      '0.0001 BTC in one coin can already move along another spend path.',
    )
    expect(describeCoinOpening({ kind: 'blocks', blocks: 144 })).toBe(
      'Another spend path can move this coin in 144 blocks.',
    )
    expect(describeCoinOpening({ kind: 'blocks', blocks: 144 }, 891_420)).toBe(
      'Another spend path can move this coin at block 891,564 (in 144 blocks).',
    )
    expect(describeCoinOpening({ kind: 'time', seconds: 20 })).toBe(
      'Another spend path can move this coin in about 1 minute.',
    )
    expect(describeOpeningEstimate({ kind: 'blocks', blocks: 2_016 })).toBe('about 14 days')
    expect(describeOpeningEstimate({ kind: 'blocks', blocks: 0 })).toBeNull()
    expect(describeOpeningEstimate({ kind: 'time', seconds: 86_400 })).toBeNull()
  })
})

describe('describeMissingSigners', () => {
  const names = ['Alice', 'Bob', 'Carol', 'Dave']
  const labelOf = (key: number) => names[key] ?? `Key @${key}`
  const twoOfThree = { signers: [{ threshold: 2, keys: [0, 1, 2] }] }

  it('names who can still sign, and how many are needed', () => {
    expect(describeMissingSigners(twoOfThree, [], labelOf)).toBe(
      'Needs 2 more: any 2 of Alice, Bob and Carol',
    )
    expect(describeMissingSigners(twoOfThree, [0], labelOf)).toBe('Needs 1 more: Bob or Carol')
    expect(describeMissingSigners(twoOfThree, [0, 2], labelOf)).toBeNull()
  })

  it('words each group of a path', () => {
    const conditions = {
      signers: [
        { threshold: 1, keys: [0] },
        { threshold: 2, keys: [1, 2, 3] },
      ],
    }

    expect(describeMissingSigners(conditions, [2], labelOf)).toBe(
      'Needs 2 more: Alice, plus Bob or Dave',
    )
    expect(describeMissingSigners({ signers: [{ threshold: 2, keys: [0, 1] }] }, [], labelOf)).toBe(
      'Needs 2 more: Alice and Bob',
    )
  })

  // As Send lists a path its seed signs with cosigners: two such paths differ only in who.
  it('names who signs a path beside the keys given, without the count', () => {
    const pair = (other: number) => ({ signers: [{ threshold: 2, keys: [0, other] }] })
    const threeOfFour = { signers: [{ threshold: 3, keys: [0, 1, 2, 3] }] }

    expect(describeOtherSigners(pair(1), [0], labelOf)).toBe('Bob')
    expect(describeOtherSigners(pair(2), [0], labelOf)).toBe('Carol')
    expect(describeOtherSigners(twoOfThree, [0], labelOf)).toBe('Bob or Carol')
    expect(describeOtherSigners(threeOfFour, [0], labelOf)).toBe('any 2 of Bob, Carol and Dave')
    expect(describeOtherSigners(twoOfThree, [0, 1], labelOf)).toBeNull()
  })
})
