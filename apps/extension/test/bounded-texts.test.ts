import { describe, expect, it } from 'vitest'
import { boundedTexts } from '../src/background/services/bounded-texts'

describe('texts held up to a number of characters', () => {
  it('drops the oldest to make room for a new one', () => {
    const texts = boundedTexts(10)

    texts.keep('first', 'aaaa')
    texts.keep('second', 'bbbb')
    texts.keep('third', 'cccc')

    expect(texts.get('first')).toBeUndefined()
    expect(texts.get('second')).toBe('bbbb')
    expect(texts.get('third')).toBe('cccc')
  })

  it('never holds one longer than the limit, and drops nothing for it', () => {
    const texts = boundedTexts(10)

    texts.keep('first', 'aaaa')
    texts.keep('long', 'b'.repeat(11))

    expect(texts.get('long')).toBeUndefined()
    expect(texts.get('first')).toBe('aaaa')
  })

  it('counts a key once however often it is kept', () => {
    const texts = boundedTexts(10)

    texts.keep('first', 'aaaa')
    texts.keep('first', 'aaaa')
    texts.keep('first', 'aaaa')
    texts.keep('second', 'bbbbbb')

    expect(texts.get('first')).toBe('aaaa')
    expect(texts.get('second')).toBe('bbbbbb')
  })

  it('holds nothing once cleared, and its whole room again', () => {
    const texts = boundedTexts(10)

    texts.keep('first', 'a'.repeat(10))
    texts.clear()
    texts.keep('second', 'b'.repeat(10))

    expect(texts.get('first')).toBeUndefined()
    expect(texts.get('second')).toBe('b'.repeat(10))
  })
})
