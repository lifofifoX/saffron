import { type ChainTip, relativeTimeFlag } from '@saffron/core'
import { beforeAll, describe, expect, it } from 'vitest'
import { coinOpenings, compileWallet, isDue, refreshPathIndexes, type WalletAnalysis } from '../src'
import { loadEngine, testKey } from './fixtures'

const tip: ChainTip = { tipHeight: 200, tipMedianTime: 1_700_100_000 }
const keys = [testKey(1), testKey(2), testKey(3)].map((key) => key.expression)

function wallet(policy: string): WalletAnalysis {
  return compileWallet({
    text: policy,
    keys: keys.slice(0, (policy.match(/@\d/g) ?? []).length),
    context: 'tr',
    network: 'regtest',
  })
}

function pathWith(analysis: WalletAnalysis, older: number): number {
  return analysis.paths.findIndex((path) => path.older === older)
}

const confirmed = (confirmations: number, lockStartTime: number | null = null) => ({
  confirmations,
  lockStartTime,
})

beforeAll(loadEngine)

describe('coinOpenings', () => {
  it('says when a relative lock opens, and warns within 30 days', () => {
    const analysis = wallet('or(99@pk(@0),1@and(pk(@1),older(52560)))')
    const recovery = pathWith(analysis, 52_560)
    const lock = { kind: 'blocks', blocks: 52_560 }
    const openings = coinOpenings(
      analysis,
      [confirmed(48_000), confirmed(48_300), confirmed(60_000), confirmed(0)],
      tip,
    )

    expect(refreshPathIndexes(analysis, tip)).toEqual([0])
    expect(openings).toEqual([
      { pathIndex: recovery, lock, remaining: { kind: 'blocks', blocks: 4_560 } },
      { pathIndex: recovery, lock, remaining: { kind: 'blocks', blocks: 4_260 } },
      { pathIndex: recovery, lock, remaining: { kind: 'blocks', blocks: 0 } },
      null,
    ])
    expect(openings.map(isDue)).toEqual([false, true, true, false])
  })

  it('warns a tenth of a shorter lock ahead, so a new coin is not due at once', () => {
    const analysis = wallet('or(99@pk(@0),1@and(pk(@1),older(4420)))')
    const openings = coinOpenings(analysis, [confirmed(1), confirmed(3_977), confirmed(3_978)], tip)

    expect(openings.map(isDue)).toEqual([false, false, true])
  })

  it('names the path that opens soonest', () => {
    const analysis = wallet('or(98@pk(@0),or(1@and(pk(@1),older(100)),1@and(pk(@2),older(50))))')

    expect(coinOpenings(analysis, [confirmed(10)], tip)).toEqual([
      {
        pathIndex: pathWith(analysis, 50),
        lock: { kind: 'blocks', blocks: 50 },
        remaining: { kind: 'blocks', blocks: 40 },
      },
    ])
  })

  it('counts time-based locks from median time past', () => {
    const older = relativeTimeFlag | 10
    const analysis = wallet(`or(99@pk(@0),1@and(pk(@1),older(${older})))`)

    expect(coinOpenings(analysis, [confirmed(1, tip.tipMedianTime - 1_000)], tip)).toEqual([
      {
        pathIndex: pathWith(analysis, older),
        lock: { kind: 'time', seconds: 5_120 },
        remaining: { kind: 'time', seconds: 4_120 },
      },
    ])
  })

  it("opens at the later of a path's wait and its block", () => {
    const analysis = wallet('or(99@pk(@0),1@and(pk(@1),and(older(10),after(1000))))')
    const recovery = pathWith(analysis, 10)
    const lock = { kind: 'blocks', blocks: 10 }

    expect(coinOpenings(analysis, [confirmed(5)], tip)).toEqual([
      { pathIndex: recovery, lock, remaining: { kind: 'blocks', blocks: 800 } },
    ])
    expect(coinOpenings(analysis, [confirmed(1)], { ...tip, tipHeight: 998 })).toEqual([
      { pathIndex: recovery, lock, remaining: { kind: 'blocks', blocks: 9 } },
    ])
  })

  it('has nothing to say when no path can refresh the coins', () => {
    const waiting = wallet('or(and(pk(@0),after(1000)),and(pk(@1),older(10)))')
    const aging = wallet('and(pk(@0),older(10))')

    expect(refreshPathIndexes(waiting, tip)).toEqual([])
    expect(coinOpenings(waiting, [confirmed(5)], tip)).toEqual([null])
    expect(coinOpenings(aging, [confirmed(5)], tip)).toEqual([null])
  })
})
