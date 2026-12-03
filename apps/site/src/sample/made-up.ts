// Every address, key and transaction on the page is made up here, and no address passes its
// checksum, so nothing copied from the page can be paid.

const hex = '0123456789abcdef'
const base58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const bech32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const range = 2147483648

export type AddressPrefix = 'bc1q' | 'bc1p'

export function step(state: number): number {
  return (state * 1103515245 + 12345) % range
}

// The share of the range a state has reached, from 0 up to 1.
export function share(state: number): number {
  return state / range
}

function drawn(seed: number, letters: string, length: number): string {
  let state = seed
  let text = ''

  while (text.length < length) {
    state = step(state)
    text += letters.charAt(Math.floor(share(state) * letters.length))
  }

  return text
}

export function address(prefix: AddressPrefix, seed: number): string {
  return prefix + drawn(seed, bech32, prefix === 'bc1p' ? 58 : 38)
}

export function transaction(seed: number): string {
  return drawn(seed, hex, 64)
}

export function inscriptionId(seed: number): string {
  return `${transaction(seed)}i0`
}

export function fingerprint(seed: number): string {
  return drawn(seed, hex, 8)
}

export function extendedKey(seed: number, keyFingerprint = fingerprint(seed)): string {
  return `[${keyFingerprint}/87'/0'/0']xpub6${drawn(seed + 1, base58, 106)}`
}
