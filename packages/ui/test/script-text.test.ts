import { describe, expect, it } from 'vitest'
import { scriptTokens } from '../src/components/script-text'

function kinds(script: string, keyNames: string[]) {
  return scriptTokens(script, keyNames)
    .filter((token) => token.kind !== 'other')
    .map((token) => `${token.kind}:${token.text}`)
}

describe('scriptTokens', () => {
  it('marks the keys, the numbers and the commas, and keeps every character', () => {
    const script = 'tr(unspendable,multi_a(2,Alice,Bob,Carol))'
    const tokens = scriptTokens(script, ['', 'Alice', 'Bob', 'Carol'])

    expect(tokens.map((token) => token.text).join('')).toBe(script)
    expect(kinds(script, ['', 'Alice', 'Bob', 'Carol'])).toEqual([
      'comma:,',
      'number:2',
      'comma:,',
      'key:Alice',
      'comma:,',
      'key:Bob',
      'comma:,',
      'key:Carol',
    ])
  })

  it("lights up a key named like a fragment or wrapper only where it's a key", () => {
    expect(kinds('and_v(v:pk(older),older(10))', ['older'])).toEqual([
      'key:older',
      'comma:,',
      'number:10',
    ])
    expect(kinds('and_v(v:pk(v),older(10))', ['v'])).toEqual(['key:v', 'comma:,', 'number:10'])
  })

  it('keeps a numbered name whole and a longer name over its prefix', () => {
    expect(kinds('pk(Key @2)', ['Key @2'])).toEqual(['key:Key @2'])
    expect(kinds('or_d(pk(Bob),pk(Bobby))', ['Bob', 'Bobby'])).toEqual([
      'key:Bob',
      'comma:,',
      'key:Bobby',
    ])
  })
})
