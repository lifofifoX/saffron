import type { TransactionPlan } from '@saffron/core'
import {
  coinOpenings,
  type DueCoins,
  dueCoins,
  refreshPathIndexes,
  type WalletAnalysis,
} from '@saffron/miniscript'
import type { WalletRead } from './wallet-read'

// Coins another spend path can move soon (`withinOpeningNotice`), and the path a refresh proposal
// sends them back to the wallet along: one without a relative lock, which starts every lock again.
export type RefreshNotice = DueCoins & { pathIndex: number }

export function refreshNotice(analysis: WalletAnalysis, read: WalletRead): RefreshNotice | null {
  const due = dueCoins(read.coins, coinOpenings(analysis, read.coins, read), {
    lockedOutpoints: new Set(),
  })
  const [pathIndex] = refreshPathIndexes(analysis, read)

  if (!due || pathIndex === undefined) return null

  return { ...due, pathIndex }
}

// A refresh pays only the wallet's own change address.
export function isRefreshPlan(plan: Pick<TransactionPlan, 'outputs'>): boolean {
  return plan.outputs.length === 1 && plan.outputs[0]?.kind === 'change'
}
