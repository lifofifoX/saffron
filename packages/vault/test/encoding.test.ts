import { describe, expect, it } from 'vitest'
import { base64ByteLength, decodeBase64, encodeBase64 } from '../src/encoding'

describe('base64', () => {
  it('round-trips bytes longer than one encoding chunk', () => {
    const bytes = Uint8Array.from({ length: 100_003 }, (_, index) => (index * 31) % 256)
    const encoded = encodeBase64(bytes)

    expect(atob(encoded).length).toBe(bytes.length)
    expect(decodeBase64(encoded)).toEqual(bytes)
    expect(base64ByteLength(encoded)).toBe(bytes.length)
  })

  it.each(['A', 'AB=', 'A===', '====', 'AB=A', 'AB-_', 'AB==AAAA', ' AAA'])(
    'refuses %j',
    (encoded) => {
      expect(base64ByteLength(encoded)).toBeNull()
      expect(decodeBase64(encoded)).toBeNull()
    },
  )

  it('reads the length from the padding', () => {
    expect([base64ByteLength(''), base64ByteLength('AA=='), base64ByteLength('AAA=')]).toEqual([
      0, 1, 2,
    ])
  })
})
