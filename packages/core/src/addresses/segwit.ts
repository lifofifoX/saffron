import { p2wpkh } from '@scure/btc-signer'
import type { BitcoinNetwork } from '../networks'

export function segwitOutput(
  publicKey: Uint8Array,
  network: BitcoinNetwork,
): { address: string; scriptPubKey: Uint8Array } {
  const payment = p2wpkh(publicKey, network.addressFormat)

  if (!payment.address) throw new Error('SegWit output has no address')

  return { address: payment.address, scriptPubKey: payment.script }
}

export function segwitAddress(publicKey: Uint8Array, network: BitcoinNetwork): string {
  return segwitOutput(publicKey, network).address
}
