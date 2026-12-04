import { describe, expect, it } from 'vitest'
import { sighashCommitment, sighashMessages } from '../src/transactions/sighash'

describe('sighashCommitment', () => {
  it('signs the whole transaction with DEFAULT on Taproot or ALL', () => {
    expect(sighashCommitment(0x00, true)).toBe('whole')
    expect(sighashCommitment(0x01, true)).toBe('whole')
    expect(sighashCommitment(0x01, false)).toBe('whole')
  })

  it('signs listings with SINGLE|ANYONECANPAY only', () => {
    expect(sighashCommitment(0x83, true)).toBe('listing')
    expect(sighashCommitment(0x83, false)).toBe('listing')
    expect(sighashCommitment(0x03, true)).toBe('partial')
  })

  it('identifies partial commitments and rejects undefined hash types', () => {
    expect(sighashCommitment(0x02, true)).toBe('partial')
    expect(sighashCommitment(0x82, false)).toBe('partial')
    expect(sighashCommitment(0x81, true)).toBe('partial')
    expect(sighashCommitment(0x00, false)).toBe(sighashMessages.defaultOutsideTaproot)
    expect(sighashCommitment(0x04, true)).toBe(sighashMessages.unknown)
    expect(sighashCommitment(0x84, true)).toBe(sighashMessages.unknown)
  })
})
