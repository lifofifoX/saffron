import { describe, expect, it } from 'vitest'
import { mapWithConcurrency } from '../src/concurrency'

describe('mapping with limited concurrency', () => {
  it('takes no new item once one fails', async () => {
    const started: number[] = []
    const items = Array.from({ length: 20 }, (_, index) => index)
    const mapped = mapWithConcurrency(items, 3, async (item) => {
      started.push(item)
      await Promise.resolve()

      if (item === 0) throw new Error('Esplora is down')

      return item
    })

    await expect(mapped).rejects.toThrow('Esplora is down')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(started).toEqual([0, 1, 2])
  })
})
