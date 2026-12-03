export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length))
}

// WebCrypto only takes ArrayBuffer-backed views, so secrets are copied and the copy is wiped after use
export async function withWipedCopy<Result>(
  bytes: Uint8Array,
  use: (copy: Uint8Array<ArrayBuffer>) => Promise<Result>,
): Promise<Result> {
  const copy = new Uint8Array(bytes)

  try {
    return await use(copy)
  } finally {
    copy.fill(0)
  }
}
