import { describe, expect, it } from 'vitest'
import { findAssetRisks, type SatFlowInput, traceSatFlow } from '../src'
import { reviewSatFlow } from '../src/transactions/sat-flow'

function input(value: bigint, overrides: Partial<SatFlowInput> = {}): SatFlowInput {
  return {
    outpoint: `${'ab'.repeat(32)}:0`,
    value,
    inscriptions: [],
    protected: false,
    ...overrides,
  }
}

const inscribed = { inscriptions: ['inscription-a', 'inscription-b'] }

describe('traceSatFlow', () => {
  it('assigns input SATS to outputs first-in-first-out and the rest to fee', () => {
    const ranges = traceSatFlow(
      [{ value: 1_000n }, { value: 2_000n }],
      [{ value: 1_500n }, { value: 1_000n }],
    )

    expect(ranges).toEqual([
      { inputIndex: 0, outputIndex: 0, start: 0n, length: 1_000n },
      { inputIndex: 1, outputIndex: 0, start: 0n, length: 500n },
      { inputIndex: 1, outputIndex: 1, start: 500n, length: 1_000n },
      { inputIndex: 1, outputIndex: null, start: 1_500n, length: 500n },
    ])
  })

  it('skips zero-value outputs', () => {
    expect(traceSatFlow([{ value: 100n }], [{ value: 0n }, { value: 100n }])).toEqual([
      { inputIndex: 0, outputIndex: 1, start: 0n, length: 100n },
    ])
  })
})

describe('findAssetRisks', () => {
  it('uses the same ordered flow for inscription landings and risks', () => {
    let reads = 0
    const outputs = [0n, 600n, 200n].map((value) => ({
      get value() {
        reads++
        return value
      },
    }))
    const { ranges, risks } = reviewSatFlow(
      [input(300n, inscribed), input(0n), input(600n, inscribed)],
      outputs,
    )

    expect(ranges).toEqual([
      [{ inputIndex: 0, outputIndex: 1, start: 0n, length: 300n }],
      [],
      [
        { inputIndex: 2, outputIndex: 1, start: 0n, length: 300n },
        { inputIndex: 2, outputIndex: 2, start: 300n, length: 200n },
        { inputIndex: 2, outputIndex: null, start: 500n, length: 100n },
      ],
    ])
    expect(risks).toMatchObject([{ inputIndex: 2, outcome: 'burned-as-fee', severity: 'warn' }])
    expect(reads).toBe(outputs.length)
  })

  it('ignores inputs without inscriptions, even when they pay the fee', () => {
    expect(findAssetRisks([input(1_000n, { protected: true })], [{ value: 500n }])).toEqual([])
  })

  it('accepts an inscribed input that lands entirely in one output', () => {
    expect(findAssetRisks([input(1_000n, inscribed)], [{ value: 1_000n }])).toEqual([])
  })

  it('blocks a protected inscription burned as fee', () => {
    const risks = findAssetRisks(
      [input(5_000n), input(1_000n, { ...inscribed, protected: true, outpoint: 'b:1' })],
      [{ value: 5_500n }],
    )

    expect(risks).toEqual([
      {
        inputIndex: 1,
        outpoint: 'b:1',
        inscriptions: ['inscription-a', 'inscription-b'],
        outcome: 'burned-as-fee',
        severity: 'block',
      },
    ])
  })

  it('only warns for an unprotected inscription burned as fee', () => {
    const risks = findAssetRisks([input(1_000n, inscribed)], [{ value: 999n }])

    expect(risks).toMatchObject([{ outcome: 'burned-as-fee', severity: 'warn' }])
  })

  it('flags an inscribed input split across outputs', () => {
    const risks = findAssetRisks(
      [input(1_000n, { ...inscribed, protected: true }), input(5_000n)],
      [{ value: 600n }, { value: 5_000n }],
    )

    expect(risks).toMatchObject([
      { inputIndex: 0, outcome: 'split-across-outputs', severity: 'block' },
    ])
  })

  it('blocks an inscription that misses its intended output', () => {
    const risks = findAssetRisks(
      [input(1_000n, { ...inscribed, intendedOutputIndex: 1 }), input(5_000n)],
      [{ value: 1_000n }, { value: 4_000n }],
    )

    expect(risks).toMatchObject([{ outcome: 'unintended-output', severity: 'block' }])
  })

  it('flags an inscription that lands whole in an output with no address', () => {
    const risks = findAssetRisks(
      [input(1_000n, { ...inscribed, protected: true }), input(5_000n)],
      [
        { value: 1_000n, address: null },
        { value: 4_000n, address: 'bc1q' },
      ],
    )

    expect(risks).toMatchObject([
      { inputIndex: 0, outcome: 'output-without-address', severity: 'block' },
    ])
  })

  it('accepts an inscription that lands entirely in its intended output', () => {
    const risks = findAssetRisks(
      [input(5_000n), input(1_000n, { ...inscribed, intendedOutputIndex: 1 })],
      [{ value: 5_000n }, { value: 1_000n }],
    )

    expect(risks).toEqual([])
  })
})
