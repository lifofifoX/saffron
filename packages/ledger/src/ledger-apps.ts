import type { NetworkName } from '@saffron/core'

export type LedgerNetwork = Extract<NetworkName, 'mainnet' | 'regtest'>

// The Ledger app each network needs. The test app writes testnet addresses, which pay the same
// scripts as regtest's.
export const ledgerApps: Record<LedgerNetwork, { name: string; addressNetwork: NetworkName }> = {
  mainnet: { name: 'Bitcoin', addressNetwork: 'mainnet' },
  regtest: { name: 'Bitcoin Test', addressNetwork: 'testnet4' },
}

// Version 2.5.0 exports a BIP87 key without showing it, which the portal relies on, and shows the
// total of the inputs it doesn't sign, which an inscription send from a standard wallet has.
export const minimumAppVersion = '2.5.0'

export function isRecentEnough(version: string): boolean {
  const parts = (text: string) => text.split(/[.-]/, 3).map(Number)
  const [major = 0, minor = 0, patch = 0] = parts(version)
  const [minimumMajor = 0, minimumMinor = 0, minimumPatch = 0] = parts(minimumAppVersion)

  if (major !== minimumMajor) return major > minimumMajor
  if (minor !== minimumMinor) return minor > minimumMinor

  return patch >= minimumPatch
}
