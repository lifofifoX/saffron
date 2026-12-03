import { receiveAndChangeEnding, templateKeyEnding } from './layout'

// A cosigner's key as BIP388 key information: [fingerprint/origin]xpub. Other wallets often
// write h for hardened steps, uppercase fingerprints, or the /<0;1>/* ending; Saffron and the
// portal keep one spelling so every member builds the same descriptor.
const keyPattern = /^\[([0-9a-fA-F]{8})((?:\/\d+['h]?)+)\]([1-9A-HJ-NP-Za-km-z]{100,120})$/

export const maximumKeyLength = 256

const keyEndings = [receiveAndChangeEnding, templateKeyEnding]

// The xpub of a normalized key, whatever its origin says.
export function extendedKeyOf(key: string): string {
  return key.slice(key.indexOf(']') + 1)
}

// Where a normalized key came from: its seed's fingerprint and the path to it, m/87'/1'/0'.
export function keyOriginOf(key: string): { fingerprint: string; path: string } {
  const match = keyPattern.exec(key)

  if (!match) throw new Error(`Not a key with its origin: ${key}`)

  const [, fingerprint = '', origin = ''] = match

  return { fingerprint, path: `m${origin}` }
}

export const keyFormatHint = "Paste a key with its origin, like [fingerprint/87'/0'/0']xpub…"

export function normalizedKey(text: string): string | null {
  const trimmed = withoutEnding(text.trim())
  const match = trimmed.length <= maximumKeyLength ? keyPattern.exec(trimmed) : null

  if (!match) return null

  const [, fingerprint = '', origin = '', extendedKey = ''] = match

  return `[${fingerprint.toLowerCase()}${origin.replaceAll('h', "'")}]${extendedKey}`
}

function withoutEnding(key: string): string {
  const ending = keyEndings.find((candidate) => key.endsWith(candidate))

  return ending ? key.slice(0, -ending.length) : key
}
