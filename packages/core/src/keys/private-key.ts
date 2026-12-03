import { hex } from '@scure/base'
import { NETWORK, TEST_NETWORK, WIF } from '@scure/btc-signer'
import { pubECDSA } from '@scure/btc-signer/utils.js'

export class InvalidPrivateKeyError extends Error {
  constructor(message = 'Enter a WIF private key or 64 hex characters') {
    super(message)
    this.name = 'InvalidPrivateKeyError'
  }
}

export type ImportedPrivateKey = {
  privateKey: Uint8Array
  publicKey: Uint8Array
}

const hexPrivateKeyPattern = /^[0-9a-f]{64}$/i

export function parsePrivateKey(input: string): ImportedPrivateKey {
  const trimmed = input.trim()
  const privateKey = hexPrivateKeyPattern.test(trimmed) ? hex.decode(trimmed) : decodeWif(trimmed)

  try {
    return { privateKey, publicKey: pubECDSA(privateKey, true) }
  } catch {
    throw new InvalidPrivateKeyError('This private key is out of range')
  }
}

function decodeWif(wif: string): Uint8Array {
  for (const network of [NETWORK, TEST_NETWORK]) {
    try {
      return WIF(network).decode(wif)
    } catch {}
  }

  throw new InvalidPrivateKeyError()
}
