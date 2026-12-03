import { describe, expect, it } from 'vitest'
import { isLookalike } from '../src/addresses/lookalike'

const used = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'

// An address of the same length as `address`, keeping its first and last characters.
function poisoned(address: string, front: number, back: number): string {
  const middle = 'x'.repeat(address.length - front - back)

  return `${address.slice(0, front)}${middle}${address.slice(-back)}`
}

describe('lookalike addresses', () => {
  it('matches a different address with the same ends', () => {
    expect(isLookalike(poisoned(used, 7, 3), used)).toBe(true)
    expect(isLookalike(poisoned(used, 6, 3), used)).toBe(false)
    expect(isLookalike(poisoned(used, 7, 2), used)).toBe(false)
  })

  it('needs a different address of the same type', () => {
    expect(isLookalike(used, used)).toBe(false)
    expect(isLookalike(`bc1p${poisoned(used, 7, 3).slice(4)}`, used)).toBe(false)
  })

  // A shortened address shows only its ends, and one type has addresses of several lengths.
  it('matches one of another length', () => {
    const scriptHash = `${used.slice(0, 7)}${'x'.repeat(52)}${used.slice(-3)}`
    const legacy = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'
    const shorter = `${legacy.slice(0, 4)}${'x'.repeat(26)}${legacy.slice(-3)}`

    expect(scriptHash).toHaveLength(62)
    expect(isLookalike(scriptHash, used)).toBe(true)
    expect(isLookalike(used, scriptHash)).toBe(true)
    expect(shorter).toHaveLength(legacy.length - 1)
    expect(isLookalike(shorter, legacy)).toBe(true)
  })

  it('compares legacy addresses past their first character', () => {
    const legacy = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'

    expect(isLookalike(poisoned(legacy, 4, 3), legacy)).toBe(true)
    expect(isLookalike(`1${poisoned(legacy, 4, 3).slice(1)}`, legacy)).toBe(false)
  })
})
