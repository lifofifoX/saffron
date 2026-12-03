import { describe, expect, it } from 'vitest'
import { decodeBigintJson, encodeBigintJson } from '../src/background/storage/bigint-json'

describe('bigint JSON', () => {
  it('round-trips nested bigints', () => {
    const value = { fee: 420n, outputs: [{ value: 10_000n, address: 'bcrt1p' }], rate: 2.5 }

    expect(decodeBigintJson(encodeBigintJson(value))).toEqual(value)
  })

  it('leaves look-alike objects without a string tag alone', () => {
    expect(decodeBigintJson('{"$bigint":5}')).toEqual({ $bigint: 5 })
  })
})
