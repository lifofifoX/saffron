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

export async function openBytes(
  key: CryptoKey,
  box: SealedBox,
  additionalData: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const nonce = decodeBase64(box.nonce)
  const ciphertext = decodeBase64(box.ciphertext)

  if (!nonce || !ciphertext) return null

  try {
    const algorithm = { name: 'AES-GCM', iv: nonce, additionalData: encodeUtf8(additionalData) }

    return new Uint8Array(await crypto.subtle.decrypt(algorithm, key, ciphertext))
  } catch {
    return null
  }
}

export function isSealedBox(value: unknown, plaintextLength?: number): value is SealedBox {
  if (!isObject(value) || typeof value.nonce !== 'string') return false
  if (typeof value.ciphertext !== 'string') return false

  const ciphertextLength = base64ByteLength(value.ciphertext)

  if (base64ByteLength(value.nonce) !== nonceLength || ciphertextLength === null) return false
  if (plaintextLength === undefined) return ciphertextLength >= tagLength

  return ciphertextLength === plaintextLength + tagLength
}
