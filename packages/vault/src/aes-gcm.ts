import { randomBytes, withWipedCopy } from './bytes'
import { base64ByteLength, decodeBase64, encodeBase64, encodeUtf8 } from './encoding'
import { isObject } from './guards'
import type { SealedBox } from './types'

const nonceLength = 12
const tagLength = 16

export async function importAesKey(keyBytes: Uint8Array): Promise<CryptoKey> {
  return withWipedCopy(keyBytes, (copy) =>
    crypto.subtle.importKey('raw', copy, 'AES-GCM', false, ['encrypt', 'decrypt']),
  )
}

export async function sealOwnedBytes(
  key: CryptoKey,
  plaintext: Uint8Array<ArrayBuffer>,
  additionalData: string,
): Promise<SealedBox> {
  try {
    const nonce = randomBytes(nonceLength)
    const algorithm = { name: 'AES-GCM', iv: nonce, additionalData: encodeUtf8(additionalData) }
    const ciphertext = await crypto.subtle.encrypt(algorithm, key, plaintext)

    return { nonce: encodeBase64(nonce), ciphertext: encodeBase64(new Uint8Array(ciphertext)) }
  } finally {
    plaintext.fill(0)
  }
}

export async function sealBytes(
  key: CryptoKey,
  plaintext: Uint8Array,
  additionalData: string,
): Promise<SealedBox> {
  const nonce = randomBytes(nonceLength)
  const algorithm = { name: 'AES-GCM', iv: nonce, additionalData: encodeUtf8(additionalData) }
  const ciphertext = await withWipedCopy(plaintext, (copy) =>
    crypto.subtle.encrypt(algorithm, key, copy),
  )

  return { nonce: encodeBase64(nonce), ciphertext: encodeBase64(new Uint8Array(ciphertext)) }
}

export function decodeSealedBox(
  value: unknown,
): { nonce: Uint8Array<ArrayBuffer>; ciphertext: Uint8Array<ArrayBuffer> } | null {
  if (!isObject(value) || typeof value.nonce !== 'string' || typeof value.ciphertext !== 'string') {
    return null
  }

  const nonce = decodeBase64(value.nonce)

  if (!nonce || nonce.length !== nonceLength) return null

  const ciphertext = decodeBase64(value.ciphertext)

  if (!ciphertext || ciphertext.length < tagLength) return null

  return { nonce, ciphertext }
}

export async function decryptBytes(
  key: CryptoKey,
  nonce: Uint8Array<ArrayBuffer>,
  ciphertext: Uint8Array<ArrayBuffer>,
  additionalData: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const algorithm = { name: 'AES-GCM', iv: nonce, additionalData: encodeUtf8(additionalData) }

    return new Uint8Array(await crypto.subtle.decrypt(algorithm, key, ciphertext))
  } catch {
    return null
  }
}

export async function openBytes(
  key: CryptoKey,
  box: SealedBox,
  additionalData: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const decoded = decodeSealedBox(box)

  if (!decoded) return null

  return decryptBytes(key, decoded.nonce, decoded.ciphertext, additionalData)
}

export function isSealedBox(value: unknown, plaintextLength?: number): value is SealedBox {
  if (!isObject(value) || typeof value.nonce !== 'string') return false
  if (typeof value.ciphertext !== 'string') return false
  if (base64ByteLength(value.nonce) !== nonceLength) return false

  const ciphertextLength = base64ByteLength(value.ciphertext)

  if (ciphertextLength === null) return false
  if (plaintextLength === undefined) return ciphertextLength >= tagLength

  return ciphertextLength === plaintextLength + tagLength
}
