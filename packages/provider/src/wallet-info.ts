// Saffron's own method for sites, beside the common ones: what the connected wallet is, up front.

export type WalletKind = 'recovery-phrase' | 'private-key' | 'ledger' | 'miniscript'

// policy: a miniscript wallet's BIP388 template, its keys written @0/**, @1/** and so on, never
// the keys themselves; null for every other kind.
export type WalletInfo = { kind: WalletKind; policy: string | null }

export type WalletInfoRequests = {
  getWalletInfo(): Promise<WalletInfo>
}
