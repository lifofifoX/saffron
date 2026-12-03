import { p2pkh, p2sh, p2tr, p2wpkh } from '@scure/btc-signer'
import type { BTC_NETWORK } from '@scure/btc-signer/utils.js'
import type { BitcoinNetwork } from '../networks'
import type { ScriptType } from '../utxos/types'
import { toXOnlyPublicKey } from './taproot'

type ScriptOutput = { address: string; script: Uint8Array }

type Payment = { address?: string; script: Uint8Array }

export function scriptOutput(
  publicKey: Uint8Array,
  scriptType: ScriptType,
  network: BitcoinNetwork,
): ScriptOutput {
  const { address, script } = payment(publicKey, scriptType, network.addressFormat)

  if (!address) throw new Error(`Could not derive a ${scriptType} address`)

  return { address, script }
}

function payment(
  publicKey: Uint8Array,
  scriptType: ScriptType,
  addressFormat: BTC_NETWORK,
): Payment {
  switch (scriptType) {
    case 'p2tr':
      return p2tr(toXOnlyPublicKey(publicKey), undefined, addressFormat)
    case 'p2wpkh':
      return p2wpkh(publicKey, addressFormat)
    case 'p2sh-p2wpkh':
      return p2sh(p2wpkh(publicKey, addressFormat), addressFormat)
    case 'p2pkh':
      return p2pkh(publicKey, addressFormat)
  }
}
