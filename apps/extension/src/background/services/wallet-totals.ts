import { buildNetwork } from '../../config/network'
import { sessionKeys } from '../../shared/storage-keys'
import type { WalletNetwork } from '../../shared/wallet-types'
import { readStorage, updateSession } from '../storage/extension-storage'

type Totals = Record<string, string>

// Each wallet's total from its last sync, on the current network: this browser session's, or the
// kept snapshot's from an earlier one. Kept apart from the snapshots, which go once they no longer
// fit together.
export async function cachedWalletTotals(): Promise<Totals> {
  const network = buildNetwork()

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

// Totals from restored snapshots are older than any sync since, so they only fill gaps.
export async function fillWalletTotals(
  network: WalletNetwork,
  entries: ReadonlyArray<readonly [walletId: string, total: string]>,
): Promise<void> {
  if (entries.length === 0) return

  await updateSession<Totals>(sessionKeys.walletTotals(network), (totals) => {
    let next: Totals | null = null

    for (const [walletId, total] of entries) {
      if (totals?.[walletId] !== undefined) continue

      next ??= { ...totals }
      next[walletId] = total
    }

    return next ?? (totals as Totals)
  })
}

export async function fillWalletTotal(
  walletId: string,
  network: WalletNetwork,
  total: string,
): Promise<void> {
  await fillWalletTotals(network, [[walletId, total]])
}

export async function forgetWalletTotals(walletId: string): Promise<void> {
  await updateSession<Totals>(sessionKeys.walletTotals(buildNetwork()), (totals) =>
    Object.fromEntries(Object.entries(totals ?? {}).filter(([id]) => id !== walletId)),
  )
}
