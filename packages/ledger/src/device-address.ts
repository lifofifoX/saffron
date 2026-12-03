import { networks } from '@saffron/core'
import { bech32, bech32m } from '@scure/base'
import { type LedgerNetwork, ledgerApps } from './ledger-apps'

// The device writes an address for its app's network, a testnet one on regtest, so it's compared
// with Saffron's by the script it pays: the same witness version and program. Every address a
// Ledger shows for Saffron is SegWit or Taproot. Decoding needs no curve library, so the popup stays
// light.
export function showsSameScript(shown: string, own: string, network: LedgerNetwork): boolean {
  const shownProgram = witnessProgram(shown, ledgerApps[network].addressNetwork)
  const ownProgram = witnessProgram(own, network)

  return shownProgram !== null && shownProgram === ownProgram
}

function witnessProgram(address: string, network: keyof typeof networks): string | null {
  const decoded = bech32m.decodeUnsafe(address) || bech32.decodeUnsafe(address)

  if (!decoded || decoded.prefix !== networks[network].addressFormat.bech32) return null

  return decoded.words.join(',')
}
