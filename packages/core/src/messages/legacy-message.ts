import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base64 } from '@scure/base'

const messagePrefix = new TextEncoder().encode('\x18Bitcoin Signed Message:\n')
const legacySignatureLength = 65
const firstHeader = 27
const lastHeader = 42 // 27 to 34 for legacy addresses, then 35 to 42 for SegWit ones (BIP137)
const compressedKeyHeader = 31 // 27 to 30 for an uncompressed key, 31 to 34 for a compressed one

export const legacySignatureOnlyMessage =
  "Saffron checks legacy message signatures only, the kind Bitcoin Core's signmessage writes."

// A compact, recoverable signature in base64 over the message's double SHA-256 with Bitcoin's
// message prefix, for the compressed key's P2PKH address, as Bitcoin Core's signmessage writes it.
export function signLegacyMessage(message: string, privateKey: Uint8Array): string {
  const signature = secp256k1.sign(legacyMessageHash(message), privateKey, {
    prehash: false,
    format: 'recovered',
  })
  const [recovery = 0] = signature

  return base64.encode(new Uint8Array([compressedKeyHeader + recovery, ...signature.slice(1)]))
}

// The key that made a legacy signed message, compressed, and the header it was written with.
export type LegacySigner = { publicKey: Uint8Array; header: number }

// Whether this public key made a legacy signed message.
export function verifyLegacyMessage(
  message: string,
  signature: string,
  publicKey: Uint8Array,
): boolean {
  const signer = recoverLegacySigner(message, signature)

  if (!signer) return false

  return secp256k1.Point.fromBytes(signer.publicKey).equals(secp256k1.Point.fromBytes(publicKey))
}

export function recoverLegacySigner(message: string, signature: string): LegacySigner | null {
  if (!isLegacySignature(signature)) throw new Error(legacySignatureOnlyMessage)

  const bytes = base64.decode(signature)
  const header = bytes[0] ?? 0
  const recovered = new Uint8Array([(header - firstHeader) % 4, ...bytes.slice(1)])

  try {
    const publicKey = secp256k1.recoverPublicKey(recovered, legacyMessageHash(message), {
      prehash: false,
    })

    return { publicKey, header }
  } catch {
    return null
  }
}

// 65 bytes with a header of BIP137's range, never a BIP322 witness, which is longer.
export function isLegacySignature(signature: string): boolean {
  const bytes = decodedBytes(signature)
  const header = bytes?.[0] ?? 0

  return bytes?.length === legacySignatureLength && header >= firstHeader && header <= lastHeader
}

// Whether a legacy signature has the header Saffron writes: the compressed key's P2PKH one.
export function hasCompressedKeyHeader(signature: string): boolean {
  const header = decodedSignature(signature)[0] ?? 0

  return header >= compressedKeyHeader && header < compressedKeyHeader + 4
}

// The double SHA-256 a legacy signature signs: the message after Bitcoin's message prefix.
export function legacyMessageHash(message: string): Uint8Array {
  const text = new TextEncoder().encode(message)

  return sha256(sha256(new Uint8Array([...messagePrefix, ...compactSize(text.length), ...text])))
}

function compactSize(length: number): number[] {
  if (length < 0xfd) return [length]
  if (length <= 0xffff) return [0xfd, length & 0xff, length >> 8]

  throw new Error('This message is too long to sign or check')
}

function decodedSignature(signature: string): Uint8Array {
  const bytes = decodedBytes(signature)

  if (!bytes) throw new Error(legacySignatureOnlyMessage)

  return bytes
}

function decodedBytes(signature: string): Uint8Array | null {
  try {
    return base64.decode(signature)
  } catch {
    return null
  }
}
