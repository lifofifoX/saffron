const encoder = new TextEncoder()

// Tokens and sessions are kept only as their SHA-256, in hex.
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text))

  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function sameDigest(first: string, second: string): boolean {
  const left = encoder.encode(first)
  const right = encoder.encode(second)

  return left.byteLength === right.byteLength && crypto.subtle.timingSafeEqual(left, right)
}
