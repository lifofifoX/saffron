import { p2tr } from '@scure/btc-signer'
import type { TaprootScriptTree } from '@scure/btc-signer/payment.js'
import type { BitcoinNetwork } from '../networks'

export type TaprootOutput = {
  address: string
  scriptPubKey: Uint8Array
  outputKey: Uint8Array
  merkleRoot: Uint8Array | undefined
}

export function toXOnlyPublicKey(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length === 32) return publicKey
  if (publicKey.length === 33) return publicKey.subarray(1)

  throw new Error(`Invalid public key length: ${publicKey.length}`)
}

export function taprootOutput(
  internalPublicKey: Uint8Array,
  network: BitcoinNetwork,
  scriptTree?: TaprootScriptTree,
): TaprootOutput {
  const internalKey = toXOnlyPublicKey(internalPublicKey)

  if (!scriptTree) return toOutput(p2tr(internalKey, undefined, network.addressFormat), undefined)

  const payment = p2tr(internalKey, scriptTree, network.addressFormat, true)

  return toOutput(payment, payment.tapMerkleRoot)
}

function toOutput(
  payment: { address?: string; script: Uint8Array; tweakedPubkey: Uint8Array },
  merkleRoot: Uint8Array | undefined,
): TaprootOutput {
  if (!payment.address) throw new Error('Taproot output has no address')

  return {
    address: payment.address,
    scriptPubKey: payment.script,
    outputKey: payment.tweakedPubkey,
    merkleRoot,
  }
}
