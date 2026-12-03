import { segwitAddress } from '../addresses/segwit'
import { taprootOutput } from '../addresses/taproot'
import { childPublicKey, extendedPublicKeyAt } from '../keys/extended-keys'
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
  scriptType: ScriptType
  publicKey: Uint8Array
  path: string
}

export function createStandardAccount(seed: Uint8Array, network: BitcoinNetwork): StandardAccount {
  return {
    network,
    ordinalsExtendedPublicKey: extendedPublicKeyAt(seed, ordinalsAccountPath(network)),
    paymentExtendedPublicKey: extendedPublicKeyAt(seed, paymentAccountPath(network)),
  }
}

// The ordinals lane is the Taproot account's receive chain: index 0 is the first address, the one
// other ordinals wallets show.
export function ordinalsAddress(account: StandardAccount, index: number): DerivedAddress {
  assertAddressIndex(index)

  const chain = chainIndex('receive')
  const publicKey = childPublicKey(account.ordinalsExtendedPublicKey, chain, index)

  return {
    address: taprootOutput(publicKey, account.network).address,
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

  const publicKey = childPublicKey(account.paymentExtendedPublicKey, chainIndex(chain), index)

  return {
    address: segwitAddress(publicKey, account.network),
    scriptType: 'p2wpkh',
    publicKey,
    path: `${paymentAccountPath(account.network)}/${chainIndex(chain)}/${index}`,
  }
}
