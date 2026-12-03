import { describe, expect, it } from 'vitest'
import { spendPathRow } from '../src'

const tip = { tipHeight: 1_000, tipMedianTime: 1_800_000_000 }
const labelOf = (key: number) => ['Owner', 'Heir', 'Alice'][key] ?? `Key @${key}`
const owner = { threshold: 1, keys: [0] }

describe('spend path rows', () => {
  it('puts who signs apart from when, and says roughly how long a block wait is', () => {
    expect(
      spendPathRow({ signers: [owner], older: null, after: null, hashLocks: 0 }, labelOf, tip),
    ).toEqual({ who: 'Owner', when: null, estimate: null })
    expect(
      spendPathRow(
        { signers: [{ threshold: 1, keys: [1] }], older: null, after: 53_560, hashLocks: 0 },
        labelOf,
        tip,
      ),
    ).toEqual({ who: 'Heir', when: 'After block 53,560', estimate: 'about 365 days from now' })
  })

  it("words a wait from each coin's confirmation as a count of blocks", () => {
    expect(
      spendPathRow({ signers: [owner], older: 52_560, after: null, hashLocks: 0 }, labelOf, null),
    ).toEqual({ who: 'Owner', when: 'After 52,560 blocks per coin', estimate: 'about 365 days' })
    expect(
      spendPathRow({ signers: [owner], older: 144, after: 53_560, hashLocks: 0 }, labelOf, tip)
        .when,
    ).toBe('After block 53,560 and after 144 blocks per coin')
  })

  it('says a passed block can spend now, and gives no time without a tip', () => {
    const conditions = { signers: [owner], older: null, after: 900, hashLocks: 0 }

    expect(spendPathRow(conditions, labelOf, tip).estimate).toBe('Can spend now')
    expect(spendPathRow(conditions, labelOf, null).estimate).toBeNull()
    expect(spendPathRow({ ...conditions, older: 144 }, labelOf, tip).estimate).toBe(
      'about 24 hours',
    )
  })

  it('keeps a secret with the signers, and a date as it is', () => {
    expect(
      spendPathRow(
        {
          signers: [{ threshold: 2, keys: [0, 1, 2] }],
          older: null,
          after: 1_900_000_000,
          hashLocks: 1,
        },
        labelOf,
        tip,
      ),
    ).toEqual({
      who: 'Any 2 of Owner, Heir and Alice, with a secret',
      when: 'After 17 March 2030, 17:46 UTC',
      estimate: null,
    })
  })
})
