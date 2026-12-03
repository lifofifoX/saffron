import { describe, expect, it } from 'vitest'
import { createVault, decodeDataKey, encodeDataKey } from '../src'

describe('data key encoding', () => {
  it('round trips the data key through base64', async () => {
    const { dataKey } = await createVault({})
    const encoded = encodeDataKey(dataKey)

    expect(atob(encoded)).toHaveLength(32)
    expect(decodeDataKey(encoded)).toEqual(dataKey)
  })

  it('rejects keys that are not 32 bytes', () => {
    expect(() => encodeDataKey(new Uint8Array(16))).toThrow('32 bytes')
    expect(() => decodeDataKey(btoa('x'.repeat(16)))).toThrow('32 bytes')
    expect(() => decodeDataKey(btoa('x'.repeat(33)))).toThrow('32 bytes')
    expect(() => decodeDataKey('not base64')).toThrow('32 bytes')
    expect(() => decodeDataKey('')).toThrow('32 bytes')
  })
})
