import { describe, expect, it } from 'vitest'
import { calibrateKdf } from '../src'

describe('calibrateKdf', () => {
  it('returns parameters within the calibration bounds', async () => {
    const settings = await calibrateKdf(50)

    expect(settings).toMatchObject({
      algorithm: 'argon2id',
      memoryKibibytes: 65536,
      parallelism: 1,
    })
    expect(Number.isInteger(settings.iterations)).toBe(true)
    expect(settings.iterations).toBeGreaterThanOrEqual(2)
    expect(settings.iterations).toBeLessThanOrEqual(10)
  })

  it('rejects a target that is not a positive number', async () => {
    await expect(calibrateKdf(0)).rejects.toThrow(RangeError)
    await expect(calibrateKdf(Number.NaN)).rejects.toThrow(RangeError)
  })
})
