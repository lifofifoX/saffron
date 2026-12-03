import { describe, expect, it } from 'vitest'
import { shortTransactionId } from '../src'

describe('shortTransactionId', () => {
  it('keeps the first and last two groups of four', () => {
    const txid = `0123abcd${'0'.repeat(48)}89ef4567`

    expect(shortTransactionId(txid)).toBe('0123abcd…89ef4567')
  })
})
