import type { BitcoinNetwork } from '../networks'
import type { ScriptType } from '../utxos/types'
import { scriptOutput } from './script-output'

export const singleAddressScriptTypes: readonly ScriptType[] = [
  'p2tr',
  'p2wpkh',
  'p2sh-p2wpkh',
  'p2pkh',
]

export function addressForScriptType(
  publicKey: Uint8Array,
  scriptType: ScriptType,
  network: BitcoinNetwork,
): string {
  return scriptOutput(publicKey, scriptType, network).address
}
