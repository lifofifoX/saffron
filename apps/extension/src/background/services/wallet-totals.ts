import { buildNetwork } from '../../config/network'
import { sessionKeys } from '../../shared/storage-keys'
import type { WalletNetwork } from '../../shared/wallet-types'
import { readStorage, updateSession } from '../storage/extension-storage'
import { loadSettings } from './settings'

type Totals = Record<string, string>

// Each wallet's total from its last sync, on the current network: this browser session's, or the
// kept snapshot's from an earlier one. Kept apart from the snapshots, which go once they no longer
// fit together.
export async function cachedWalletTotals(): Promise<Totals> {
  const { network } = await loadSettings()

  return (await readStorage<Totals>('session', sessionKeys.walletTotals(network))) ?? {}
}

export async function recordWalletTotal(
  walletId: string,
  network: WalletNetwork,
  total: string,
): Promise<void> {
  await updateSession<Totals>(sessionKeys.walletTotals(network), (totals) =>
    totals?.[walletId] === total ? totals : { ...totals, [walletId]: total },
  )
}

// A total from a restored snapshot is older than any sync since, so it only fills a gap.
export async function fillWalletTotal(
  walletId: string,
  network: WalletNetwork,
  total: string,
): Promise<void> {
  await updateSession<Totals>(sessionKeys.walletTotals(network), (totals) =>
    totals?.[walletId] === undefined ? { ...totals, [walletId]: total } : totals,
  )
}

export async function forgetWalletTotals(walletId: string): Promise<void> {
  await updateSession<Totals>(sessionKeys.walletTotals(buildNetwork()), (totals) =>
    Object.fromEntries(Object.entries(totals ?? {}).filter(([id]) => id !== walletId)),
  )
}
