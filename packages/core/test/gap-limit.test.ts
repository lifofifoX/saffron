import { describe, expect, it } from 'vitest'
import {
  AddressScanLimitError,
  changeWindowFullMessage,
  freeChangeIndex,
  gapLimit,
  isScannedIndex,
  lastIssuableIndex,
  lastScannedIndex,
  nextAddressScanRange,
  scanAddressChain,
} from '../src'

function scanWith(
  usedIndexes: number[] | ((index: number) => boolean),
  options: { knownUsedIndexes?: number[]; maximumAddressIndex?: number; firstIndex?: number } = {},
) {
  const queried: number[] = []
  const isUsed =
    typeof usedIndexes === 'function' ? usedIndexes : (index: number) => usedIndexes.includes(index)
  const result = scanAddressChain({
    gapLimit: 5,
    maximumAddressIndex: options.maximumAddressIndex ?? 1_000,
    usedIndexes: options.knownUsedIndexes ?? [],
    ...(options.firstIndex === undefined ? {} : { firstIndex: options.firstIndex }),
    addressesAt: (indexes) => indexes.map((index) => `address-${index}`),
    usedAmong: async (addresses) =>
      new Set(
        addresses.filter((address) => {
          const index = Number(address.split('-')[1])

          queried.push(index)

          return isUsed(index)
        }),
      ),
  })

  return { result, queried }
}

describe('gap-limit scanning', () => {
  it('stops after a full gap of unused addresses on an empty chain', async () => {
    const { result, queried } = scanWith([])

    expect(await result).toEqual([])
    expect(queried).toEqual([0, 1, 2, 3, 4])
  })

  it('keeps scanning past each used address', async () => {
    const { result, queried } = scanWith([0, 3, 8])

    expect(await result).toEqual([0, 3, 8])
    expect(Math.max(...queried)).toBe(13)
    expect(new Set(queried).size).toBe(queried.length)
  })

  it('misses an address beyond the gap, by design', async () => {
    const { result } = scanWith([0, 7])

    expect(await result).toEqual([0])
  })

  it('checks only addresses not yet known to be used and returns what it found', async () => {
    const { result, queried } = scanWith([0, 1, 2, 4], { knownUsedIndexes: [0, 1, 2] })

    expect(await result).toEqual([4])
    expect(queried).toEqual([3, 4, 5, 6, 7, 8, 9])
  })

  it('goes on from the index its caller names, past what the caller checked', async () => {
    const { result, queried } = scanWith([3, 8], { knownUsedIndexes: [3], firstIndex: 5 })

    expect(await result).toEqual([8])
    expect(queried).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13])
  })

  it('checks nothing when its caller checked the whole window', async () => {
    const { result, queried } = scanWith([3], { knownUsedIndexes: [3], firstIndex: 9 })

    expect(await result).toEqual([])
    expect(queried).toEqual([])
  })

  it('finds a payment to an older address after a newer one was used', async () => {
    const { result, queried } = scanWith([0, 5, 6], { knownUsedIndexes: [0, 6] })

    expect(await result).toEqual([5])
    expect(queried).toEqual([1, 2, 3, 4, 5, 7, 8, 9, 10, 11])
  })

  it('throws before checking an index above its maximum', async () => {
    const { result, queried } = scanWith(() => true, {
      knownUsedIndexes: [0, 1, 2],
      maximumAddressIndex: 50,
    })

    await expect(result).rejects.toThrow(AddressScanLimitError)
    expect(Math.max(...queried)).toBeLessThanOrEqual(50)
  })

  it('finds a long history within the maximum', async () => {
    const { result } = scanWith((index) => index < 40, { maximumAddressIndex: 50 })

    expect(await result).toHaveLength(40)
  })

  it('reports the last index a scan covers', async () => {
    const { result, queried } = scanWith([], { knownUsedIndexes: [2, 7] })

    await result
    expect(lastScannedIndex([2, 7], 5)).toBe(12)
    expect(Math.max(...queried)).toBe(12)
    expect(lastScannedIndex([], 5)).toBe(4)
  })

  it('counts an index as scanned up to a full gap past the last used one', () => {
    expect(isScannedIndex([], gapLimit - 1)).toBe(true)
    expect(isScannedIndex([], gapLimit)).toBe(false)
    expect(isScannedIndex([2, 7], 7 + gapLimit)).toBe(true)
    expect(isScannedIndex([2, 7], 8 + gapLimit)).toBe(false)
  })
})

describe('the next free change index', () => {
  it('skips indexes that transactions still hold, but stays within the gap', () => {
    expect(freeChangeIndex([], -1, [])).toBe(0)
    expect(freeChangeIndex([0, 3], 5, [])).toBe(6)
    expect(freeChangeIndex([], -1, [19, 0, 1])).toBe(2)
    expect(freeChangeIndex([4], -1, [2])).toBe(5)
    expect(() =>
      freeChangeIndex(
        [],
        -1,
        Array.from({ length: 20 }, (_, index) => index),
      ),
    ).toThrow(changeWindowFullMessage)
  })

  it('ignores history across a gap until a reachable payment bridges it', () => {
    const high = gapLimit + 8
    expect(freeChangeIndex([high], -1, [])).toBe(0)
    expect(freeChangeIndex([high], 1, [2])).toBe(3)
    expect(() => freeChangeIndex([high], high + 1, [])).toThrow(changeWindowFullMessage)
    expect(freeChangeIndex([high, gapLimit - 1], -1, [])).toBe(high + 1)
  })

  it('refuses an index past the gap that reservations alone reach, where a restore would not look', () => {
    expect(freeChangeIndex([], gapLimit - 2, [])).toBe(gapLimit - 1)
    expect(() => freeChangeIndex([], gapLimit - 1, [])).toThrow(changeWindowFullMessage)
    expect(freeChangeIndex([4], 4 + gapLimit - 1, [])).toBe(4 + gapLimit)
    expect(() => freeChangeIndex([4], 4 + gapLimit, [])).toThrow(changeWindowFullMessage)
  })
})

describe('nextAddressScanRange', () => {
  it('steps in gap-sized inclusive batches after the scanned index', () => {
    expect(nextAddressScanRange(gapLimit - 1)).toEqual({ start: gapLimit, end: gapLimit * 2 - 1 })
    expect(nextAddressScanRange(gapLimit * 2 - 1)).toEqual({
      start: gapLimit * 2,
      end: gapLimit * 3 - 1,
    })
  })

  it('clamps the final batch at the issuable ceiling and stops past it', () => {
    expect(nextAddressScanRange(lastIssuableIndex - 5)).toEqual({
      start: lastIssuableIndex - 4,
      end: lastIssuableIndex,
    })
    expect(nextAddressScanRange(lastIssuableIndex - 1)).toEqual({
      start: lastIssuableIndex,
      end: lastIssuableIndex,
    })
    expect(nextAddressScanRange(lastIssuableIndex)).toBeNull()
    expect(nextAddressScanRange(lastIssuableIndex + 10)).toBeNull()
  })
})
