const base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/
const base64UrlPattern = /^[A-Za-z0-9_-]+$/
const encodeChunkSize = 0x8000

// Sealed snapshots run to megabytes, so bytes become characters a chunk at a time.
export function encodeBase64(bytes: Uint8Array): string {
  const chunks: string[] = []

  for (let start = 0; start < bytes.length; start += encodeChunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(start, start + encodeChunkSize)))
  }

  return btoa(chunks.join(''))
}

// How many bytes padded base64 holds, without decoding it; null when it isn't padded base64.
export function base64ByteLength(encoded: string): number | null {
  if (encoded.length % 4 !== 0 || !base64Pattern.test(encoded)) return null

  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0

  return (encoded.length / 4) * 3 - padding
}

export function decodeBase64(encoded: string): Uint8Array<ArrayBuffer> | null {
  if (base64ByteLength(encoded) === null) return null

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
  return new TextEncoder().encode(text)
}

export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}
