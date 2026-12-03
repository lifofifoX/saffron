import { p2wpkh } from '@scure/btc-signer'
import type { BitcoinNetwork } from '../networks'

export function segwitAddress(publicKey: Uint8Array, network: BitcoinNetwork): string {
  const payment = p2wpkh(publicKey, network.addressFormat)

  if (!payment.address) throw new Error('SegWit output has no address')

  return payment.address
}
