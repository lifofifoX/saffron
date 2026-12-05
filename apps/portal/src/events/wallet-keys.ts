import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { tokenBytes, walletIdBytes } from '@saffron/relay/protocol'
import { base64urlnopad } from '@scure/base'
import { openJson, sealJson } from '../sealing'

// A wallet's secret lives only in the invite link's #fragment, which browsers never send to a
// server. Everything the relay sees is derived from it one way: the wallet's ID, and the token
// that lets members in. Members seal every event with a key the relay never sees.

export type WalletKeys = { walletId: string; token: string; sealing: CryptoKey }

const secretLength = 32
const secretPattern = /^[A-Za-z0-9_-]{43}$/
const walletIdInfo = 'saffron wallet id'
const emptySalt = new Uint8Array()
const knownWalletIds = new Map<string, string>()
let encoder: TextEncoder | null = null

function encoded(text: string): Uint8Array<ArrayBuffer> {
  encoder ??= new TextEncoder()
  return encoder.encode(text)
}

export function newWalletSecret(): string {
  return base64urlnopad.encode(crypto.getRandomValues(new Uint8Array(secretLength)))
}

// 43 characters carry two bits past the 32 bytes, which must be zero for the secret to decode.
export function isWalletSecret(text: string): boolean {
  if (!secretPattern.test(text)) return false

  try {
    base64urlnopad.decode(text)
  } catch {
    return false
  }

  return true
}

// Pages name a wallet by its ID, so the portal finds it from a secret at once.
export function walletIdOf(secret: string): string {
  const known = knownWalletIds.get(secret)

  if (known) return known

  const bytes = hkdf(
    sha256,
    base64urlnopad.decode(secret),
    emptySalt,
    encoded(walletIdInfo),
    walletIdBytes,
  )
  const walletId = base64urlnopad.encode(bytes)

  knownWalletIds.set(secret, walletId)

  return walletId
}

export async function walletKeys(secret: string): Promise<WalletKeys> {
  const material = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(base64urlnopad.decode(secret)),
    'HKDF',
    false,
    ['deriveBits', 'deriveKey'],
  )
  const [token, sealing] = await Promise.all([
    derivedBytes(material, 'saffron wallet token', tokenBytes),
    crypto.subtle.deriveKey(
      hkdfParams('saffron wallet sealing key'),
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    ),
  ])

  return {
    walletId: walletIdOf(secret),
    token: base64urlnopad.encode(token),
    sealing,
  }
}

export function seal(keys: WalletKeys, value: unknown): Promise<string> {
  return sealJson(keys.sealing, keys.walletId, value)
}

export function open(keys: WalletKeys, body: string): Promise<unknown> {
  return openJson(keys.sealing, keys.walletId, body)
}

async function derivedBytes(
  material: CryptoKey,
  info: string,
  length: number,
): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.deriveBits(hkdfParams(info), material, length * 8))
}

function hkdfParams(info: string): HkdfParams {
  return {
    name: 'HKDF',
    hash: 'SHA-256',
    salt: emptySalt,
    info: encoded(info),
  }
}
