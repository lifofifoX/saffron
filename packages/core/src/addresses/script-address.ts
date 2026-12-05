import { hex } from '@scure/base'
import { OP, OutScript } from '@scure/btc-signer'
import { equalBytes } from '@scure/btc-signer/utils.js'
import type { BitcoinNetwork } from '../networks'
import { addressCoderFor } from './parse'

// The address an output script pays, or null for a script no address writes. btc-signer reads a
// push however it is written, so 00 4c 14 <hash> decodes like 00 14 <hash>, but only the second is
// the script the address pays: by consensus the first is no witness program, and anyone can spend
// it. So a script has an address only when it is, byte for byte, the script that address writes.
export function addressOfScript(script: Uint8Array, network: BitcoinNetwork): string | null {
  try {
    const decoded = OutScript.decode(script)

    if (!equalBytes(OutScript.encode(decoded), script)) return null

    return addressCoderFor(network).encode(decoded)
  } catch {
    return null
  }
}

// An output no address stands for, by its script whole, in hex: the bytes a signature covers. One
// that starts with OP_RETURN only writes them on chain.
export type BareScript = { hex: string; data: boolean }

export function bareScriptOf(script: Uint8Array): BareScript {
  return { hex: hex.encode(script), data: script[0] === OP.RETURN }
}
