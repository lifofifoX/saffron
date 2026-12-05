import { base64urlnopad } from '@scure/base'

// JSON sealed with AES-GCM, as base64url of the IV then the ciphertext. The additional data ties
// it to the wallet or account it belongs to.

const ivLength = 12
let encoder: TextEncoder | null = null
let decoder: TextDecoder | null = null

function textEncoder(): TextEncoder {
  encoder ??= new TextEncoder()
  return encoder
}

function textDecoder(): TextDecoder {
  decoder ??= new TextDecoder()
  return decoder
}

export async function sealJson(
  key: CryptoKey,
  additionalData: string,
  value: unknown,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(ivLength))
  const encode = textEncoder()
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encode.encode(additionalData) },
    key,
    encode.encode(JSON.stringify(value)),
  )

  return base64urlnopad.encode(concat(iv, new Uint8Array(sealed)))
}

export async function openJson(
  key: CryptoKey,
  additionalData: string,
  body: string,
): Promise<unknown> {
  const bytes = new Uint8Array(base64urlnopad.decode(body))
  const opened = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: bytes.subarray(0, ivLength),
      additionalData: textEncoder().encode(additionalData),
    },
    key,
    bytes.subarray(ivLength),
  )

  return JSON.parse(textDecoder().decode(opened))
}

function concat(first: Uint8Array, second: Uint8Array): Uint8Array {
  const joined = new Uint8Array(first.length + second.length)

  joined.set(first)
  joined.set(second, first.length)

  return joined
}
