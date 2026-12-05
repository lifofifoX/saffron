const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/
const base64UrlPattern = /^[A-Za-z0-9_-]+$/
const doublePadCharacters = 'AQgw'
const singlePadCharacters = 'AEIMQUYcgkosw048'
const encodeChunkSize = 0x8000

function hasCanonicalPadding(encoded: string): boolean {
  if (encoded.endsWith('==')) {
    const preceding = encoded[encoded.length - 3]
    return preceding !== undefined && doublePadCharacters.includes(preceding)
  }
  if (encoded.endsWith('=')) {
    const preceding = encoded[encoded.length - 2]
    return preceding !== undefined && singlePadCharacters.includes(preceding)
  }

  return true
}

type NativeBase64Bytes = Uint8Array & { toBase64?: () => string }
type NativeBase64Constructor = typeof Uint8Array & {
  fromBase64?: (
    encoded: string,
    options?: { lastChunkHandling?: 'loose' | 'strict' | 'stop-before-partial' },
  ) => Uint8Array<ArrayBuffer>
}

let utf8Encoder: TextEncoder | null = null
let utf8Decoder: TextDecoder | null = null

function paddedByteLength(encoded: string): number {
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0

  return (encoded.length / 4) * 3 - padding
}

// Sealed snapshots run to megabytes, so use native base64 where available and chunk otherwise.
export function encodeBase64(bytes: Uint8Array): string {
  const native = (bytes as NativeBase64Bytes).toBase64

  if (typeof native === 'function') return native.call(bytes)

  const chunks: string[] = []

  for (let start = 0; start < bytes.length; start += encodeChunkSize) {
    const slice = bytes.subarray(start, start + encodeChunkSize)

    chunks.push(String.fromCharCode.apply(null, slice as unknown as number[]))
  }

  return btoa(chunks.join(''))
}

// How many bytes canonical padded base64 holds, without decoding it; null otherwise.
export function base64ByteLength(encoded: string): number | null {
  if (encoded.length % 4 !== 0 || !base64Pattern.test(encoded) || !hasCanonicalPadding(encoded)) {
    return null
  }

  return paddedByteLength(encoded)
}

export function decodeBase64(encoded: string): Uint8Array<ArrayBuffer> | null {
  if (encoded.length % 4 !== 0) return null

  const fromBase64 = (Uint8Array as NativeBase64Constructor).fromBase64

  if (typeof fromBase64 === 'function') {
    const expectedLength = paddedByteLength(encoded)

    try {
      const bytes = fromBase64(encoded, { lastChunkHandling: 'strict' })

      // Native fromBase64 ignores ASCII whitespace; strict decoding drops at least 4 characters
      // (3 bytes) whenever whitespace is present, so exact byte length rejects it in O(1).
      if (bytes.length !== expectedLength) {
        bytes.fill(0)
        return null
      }

      return bytes
    } catch {
      return null
    }
  }

  if (!base64Pattern.test(encoded) || !hasCanonicalPadding(encoded)) return null

  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)

  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)

  return bytes
}

export function isBase64Url(value: string): boolean {
  return base64UrlPattern.test(value)
}

export function encodeHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function encodeUtf8(text: string): Uint8Array<ArrayBuffer> {
  utf8Encoder ??= new TextEncoder()

  return utf8Encoder.encode(text)
}

export function decodeUtf8(bytes: Uint8Array): string {
  utf8Decoder ??= new TextDecoder('utf-8', { fatal: true })

  return utf8Decoder.decode(bytes)
}
