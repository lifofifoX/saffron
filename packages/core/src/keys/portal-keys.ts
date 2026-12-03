import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { privateKeysAt } from './extended-keys'

// "SAFF" in ASCII as a hardened purpose no BIP uses, so no wallet ever derives a coin here.
export const portalKeyPath = "m/1396786758'/0'"

export type PortalKeys = {
  privateKey: Uint8Array // signs sign-ins
  publicKey: Uint8Array // x-only, the account
  listKey: Uint8Array // seals the account's list of miniscript wallets
}

const keyLength = 32

// A seed's keys for one portal origin. Each origin gets its own, so one portal can't link an
// account to another's, and neither links it to the seed's coins.
export function portalKeys(seed: Uint8Array, origin: string): PortalKeys {
  if (new URL(origin).origin !== origin) throw new Error(`Not an origin: ${origin}`)

  const root = privateKeysAt(seed, [portalKeyPath]).get(portalKeyPath)

  if (!root) throw new Error('No portal key in this seed')

  const secret = hmac(sha256, root, new TextEncoder().encode(origin))

  root.fill(0)

  const privateKey = hkdf(sha256, secret, undefined, info('saffron portal sign-in'), keyLength)
  const listKey = hkdf(sha256, secret, undefined, info('saffron portal wallet list'), keyLength)

  secret.fill(0)

  if (!secp256k1.utils.isValidSecretKey(privateKey)) {
    privateKey.fill(0)
    listKey.fill(0)
    throw new Error('This seed gives no portal key for this origin')
  }

  return { privateKey, publicKey: schnorr.getPublicKey(privateKey), listKey }
}

function info(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}
