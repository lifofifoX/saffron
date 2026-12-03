import type { WalletSummary } from '../../../../shared/wallet-types'

export type WalletGroup = { wallet: WalletSummary; miniscriptWallets: WalletSummary[] }

// Each miniscript wallet sits under the seed it belongs to.
export function grouped(wallets: WalletSummary[]): WalletGroup[] {
  return wallets
    .filter((wallet) => wallet.parentWalletId === null)
    .map((wallet) => ({
      wallet,
      miniscriptWallets: wallets.filter((child) => child.parentWalletId === wallet.id),
    }))
}
