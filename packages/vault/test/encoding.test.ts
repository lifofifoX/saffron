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

  it.each([
    'A',
    'AB=',
    'A===',
    '====',
    'AB=A',
    'AB-_',
    'AB==AAAA',
    ' AAA',
    'AB==',
    'AC==',
    'AAB=',
    'AAD=',
  ])('refuses %j', (encoded) => {
    expect(base64ByteLength(encoded)).toBeNull()
    expect(decodeBase64(encoded)).toBeNull()
  })

  it('uses native base64 hooks when present and wipes bytes rejected for whitespace', () => {
    const ctor = Uint8Array as typeof Uint8Array & {
      fromBase64?: (
        encoded: string,
        options?: { lastChunkHandling?: 'strict' },
      ) => Uint8Array<ArrayBuffer>
    }
    const proto = Uint8Array.prototype as Uint8Array & { toBase64?: () => string }
    const originalFrom = ctor.fromBase64
    const originalTo = proto.toBase64
    let lastDecoded: Uint8Array | null = null

    try {
      proto.toBase64 = function toBase64() {
        return btoa(String.fromCharCode(...this))
      }
      ctor.fromBase64 = (encoded, options) => {
        expect(options?.lastChunkHandling).toBe('strict')
        const cleaned = encoded.replace(/\s+/g, '')
        const binary = atob(cleaned)
        const bytes = new Uint8Array(binary.length)

        for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
        lastDecoded = bytes

        return bytes
      }

      expect(encodeBase64(Uint8Array.of(1, 2, 3))).toBe('AQID')
      expect(decodeBase64('AQID')).toEqual(Uint8Array.of(1, 2, 3))
      expect(decodeBase64('AQID    ')).toBeNull()
      expect(lastDecoded).toEqual(new Uint8Array(3))
    } finally {
      if (originalFrom === undefined) delete ctor.fromBase64
      else ctor.fromBase64 = originalFrom
      if (originalTo === undefined) delete proto.toBase64
      else proto.toBase64 = originalTo
    }
  })

  it('reads the length from the padding', () => {
    expect([base64ByteLength(''), base64ByteLength('AA=='), base64ByteLength('AAA=')]).toEqual([
      0, 1, 2,
    ])
  })
})
