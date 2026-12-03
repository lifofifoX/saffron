import { secp256k1 } from '@noble/curves/secp256k1.js'
import { base64 } from '@scure/base'
import { p2pkh } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import {
  bip322AddressTypesMessage,
  legacyTaprootMessage,
  signBip322Simple,
  signLegacyMessage,
  verifyMessageForAddress,
} from '../src'
import { external, keys, network } from './wallet-fixtures'

const message = 'Sign in to the Saffron portal'

// The same signature written with another of BIP137's headers.
function withHeaderOffset(signature: string, offset: number): string {
  const bytes = base64.decode(signature)

  bytes[0] = (bytes[0] ?? 0) + offset

  return base64.encode(bytes)
}

function verifies(signature: string, address: string, text = message): boolean {
  return verifyMessageForAddress({ message: text, signature, address, network })
}

describe('verifyMessageForAddress', () => {
  it('checks a legacy signature against each address its header stands for', () => {
    const signature = signLegacyMessage(message, keys.legacy.privateKey)

    expect(verifies(signature, keys.legacy.address)).toBe(true)
    expect(verifies(signature, external.segwit)).toBe(false)
    expect(verifies(signature, keys.legacy.address, `${message}.`)).toBe(false)
  })

  it('takes BIP137 SegWit headers for their own address type only', () => {
    const nested = signLegacyMessage(message, keys.nested.privateKey)
    const native = signLegacyMessage(message, keys.receive.privateKey)

    expect(verifies(withHeaderOffset(nested, 4), keys.nested.address)).toBe(true)
    expect(verifies(withHeaderOffset(native, 8), keys.receive.address)).toBe(true)
    expect(verifies(withHeaderOffset(native, 4), keys.receive.address)).toBe(false)
  })

  it('takes the compressed P2PKH header on SegWit addresses, as some wallets write it', () => {
    expect(verifies(signLegacyMessage(message, keys.nested.privateKey), keys.nested.address)).toBe(
      true,
    )
    expect(
      verifies(signLegacyMessage(message, keys.receive.privateKey), keys.receive.address),
    ).toBe(true)
  })

  it("takes an uncompressed key's header for that key's P2PKH address only", () => {
    const signature = withHeaderOffset(signLegacyMessage(message, keys.legacy.privateKey), -4)
    const uncompressed = secp256k1.getPublicKey(keys.legacy.privateKey, false)
    const address = p2pkh(uncompressed, network.addressFormat).address ?? ''

    expect(verifies(signature, address)).toBe(true)
    expect(verifies(signature, keys.legacy.address)).toBe(false)
  })

  it('checks BIP322 simple signatures for Taproot and P2WPKH', () => {
    const taproot = signBip322Simple({
      message,
      address: keys.ordinals.address,
      privateKey: keys.ordinals.privateKey,
      network,
    })
    const segwit = signBip322Simple({
      message,
      address: keys.receive.address,
      privateKey: keys.receive.privateKey,
      network,
    })

    expect(verifies(taproot, keys.ordinals.address)).toBe(true)
    expect(verifies(segwit, keys.receive.address)).toBe(true)
    expect(verifies(segwit, external.segwit)).toBe(false)
  })

  it('refuses a legacy signature for a Taproot address, and BIP322 for older types', () => {
    const legacy = signLegacyMessage(message, keys.ordinals.privateKey)
    const segwit = signBip322Simple({
      message,
      address: keys.receive.address,
      privateKey: keys.receive.privateKey,
      network,
    })

    expect(() => verifies(legacy, keys.ordinals.address)).toThrow(legacyTaprootMessage)
    expect(() => verifies(segwit, keys.legacy.address)).toThrow(bip322AddressTypesMessage)
  })
})
