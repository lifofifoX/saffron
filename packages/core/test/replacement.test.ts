import { describe, expect, it } from 'vitest'
import { childFee, outbids, relayFeeRate, replacementFee } from '../src'

const replaced = { fee: 1_000n, virtualSize: 200 } // 5 sat/vB

describe('replacement fees', () => {
  it('outbids only with more fee by the relay fee for its own size, at a higher rate', () => {
    expect(outbids({ fee: 1_200n, virtualSize: 200 }, replaced)).toBe(true)
    expect(outbids({ fee: 1_199n, virtualSize: 200 }, replaced)).toBe(false)
    expect(outbids({ fee: 1_400n, virtualSize: 300 }, replaced)).toBe(false) // a lower rate
    expect(relayFeeRate).toBe(1)
  })

  it('asks the rate given, or the least that outbids', () => {
    expect(replacementFee(replaced, 10, 200)).toBe(2_000n)
    expect(replacementFee(replaced, 2, 200)).toBe(1_200n)
    expect(replacementFee(replaced, 2, 400)).toBe(2_001n)

    for (const virtualSize of [120, 200, 260, 400]) {
      expect(
        outbids({ fee: replacementFee(replaced, 1, virtualSize), virtualSize }, replaced),
      ).toBe(true)
    }
  })

  it('pays a higher rate in whole SATS per 1,000 vB, as older nodes compare them', () => {
    const stuck = { fee: 3_513n, virtualSize: 198 } // 17,742.4 sat/kvB

    expect(outbids({ fee: 3_726n, virtualSize: 210 }, stuck)).toBe(false) // 17,742.9 sat/kvB
    expect(replacementFee(stuck, 2, 210)).toBe(3_727n)
  })

  it("keeps paying for a child's parent when it replaces the child", () => {
    const parent = { fee: 200n, virtualSize: 200 } // 1 sat/vB

    expect(replacementFee(replaced, 10, 200, parent)).toBe(3_800n)
    expect(replacementFee(replaced, 2, 200, null)).toBe(1_200n)
  })

  it('pays for the parent too, and at least the relay fee for the child', () => {
    expect(childFee(replaced, 10, 150)).toBe(2_500n)
    expect(childFee(replaced, 2, 150)).toBe(150n)
  })
})
