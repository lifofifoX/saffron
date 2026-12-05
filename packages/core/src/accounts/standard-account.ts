import { hex } from '@scure/base'
import { segwitOutput } from '../addresses/segwit'
import { taprootOutput } from '../addresses/taproot'
import { childPublicKey, extendedPublicKeysAt } from '../keys/extended-keys'
import {
  type AddressChain,
  assertAddressIndex,
  chainIndex,
  ordinalsAccountPath,
  paymentAccountPath,
} from '../keys/paths'
import type { BitcoinNetwork } from '../networks'
import type { ScriptType } from '../utxos/types'

export type StandardAccount = {
  network: BitcoinNetwork
  ordinalsExtendedPublicKey: string
  paymentExtendedPublicKey: string
}

export type DerivedAddress = {
  address: string
  scriptPubKey: string
  scriptType: ScriptType
  publicKey: Uint8Array
  path: string
}

export function createStandardAccount(seed: Uint8Array, network: BitcoinNetwork): StandardAccount {
  const [ordinalsExtendedPublicKey, paymentExtendedPublicKey] = extendedPublicKeysAt(seed, [
    ordinalsAccountPath(network),
    paymentAccountPath(network),
  ]) as [string, string]

  return { network, ordinalsExtendedPublicKey, paymentExtendedPublicKey }
}

// The ordinals lane is the Taproot account's receive chain: index 0 is the first address, the one
// other ordinals wallets show.
export function ordinalsAddress(account: StandardAccount, index: number): DerivedAddress {
  assertAddressIndex(index)

  const chain = chainIndex('receive')
  const publicKey = childPublicKey(account.ordinalsExtendedPublicKey, chain, index)
  const output = taprootOutput(publicKey, account.network)

  return {
    address: output.address,
    scriptPubKey: hex.encode(output.scriptPubKey),
    scriptType: 'p2tr',
    publicKey,
    path: `${ordinalsAccountPath(account.network)}/${chain}/${index}`,
  }
}

export function paymentAddress(
  account: StandardAccount,
  chain: AddressChain,
  index: number,
): DerivedAddress {
  assertAddressIndex(index)

  const chainNumber = chainIndex(chain)
  const publicKey = childPublicKey(account.paymentExtendedPublicKey, chainNumber, index)
  const output = segwitOutput(publicKey, account.network)

  return {
    address: output.address,
    scriptPubKey: hex.encode(output.scriptPubKey),
    scriptType: 'p2wpkh',
    publicKey,
    path: `${paymentAccountPath(account.network)}/${chainNumber}/${index}`,
  }
}
