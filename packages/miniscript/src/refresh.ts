import {
  absoluteLockReached,
  absoluteLockRemaining,
  type ChainTip,
  isProtected,
  type ProtectionContext,
  type RelativeLock,
  relativeLockOf,
  relativeLockRemaining,
  roughSeconds,
  sumValues,
  type WalletUtxo,
  withinOpeningNotice,
} from '@saffron/core'
import type { WalletAnalysis } from './types'

// A path whose relative lock opens for a coin, the lock, and what is left of it (0 once open).
export type Opening = { pathIndex: number; lock: RelativeLock; remaining: RelativeLock }

type AgingCoin = Pick<WalletUtxo, 'confirmations' | 'lockStartTime'>

// Paths a refresh can send along now: no wait since each coin confirmed, no secret, and any
// block or date reached. Sending a coin back to the wallet starts every relative lock again.
export function refreshPathIndexes(analysis: WalletAnalysis, tip: ChainTip): number[] {
  return analysis.signablePaths.filter((pathIndex) => {
    const path = analysis.paths[pathIndex]

    return (
      path !== undefined &&
      path.older === null &&
      path.hashes.length === 0 &&
      (path.after === null || absoluteLockReached(path.after, tip))
    )
  })
}

// Each coin's soonest opening. A wallet no refresh can help, one without a refresh path, has none,
// and neither does an unconfirmed coin.
export function coinOpenings(
  analysis: WalletAnalysis,
  coins: AgingCoin[],
  tip: ChainTip,
): (Opening | null)[] {
  if (refreshPathIndexes(analysis, tip).length === 0) return coins.map(() => null)

  return coins.map((coin) => coinOpening(analysis, coin, tip))
}

// Within the notice, when Saffron and the portal warn and offer a refresh.
export function isDue(opening: Opening | null): opening is Opening {
  return opening !== null && withinOpeningNotice(opening.remaining, opening.lock)
}

// What Saffron and the portal say about the coins another path can move within the notice.
export type DueCoins = {
  value: bigint
  coinCount: number
  keptCount: number // of them, coins a bitcoin send keeps, so a refresh leaves them out
  soonest: RelativeLock
}

export function dueCoins(
  coins: WalletUtxo[],
  openings: (Opening | null)[],
  context: ProtectionContext,
): DueCoins | null {
  const soonest = soonestOpening(openings.filter(isDue))

  if (!soonest) return null

  const due = coins.filter((_, position) => isDue(openings[position] ?? null))

  return {
    value: sumValues(due),
    coinCount: due.length,
    keptCount: due.filter((coin) => isProtected(coin, context)).length,
    soonest: soonest.remaining,
  }
}

// The opening that comes first among these.
export function soonestOpening(openings: (Opening | null)[]): Opening | null {
  let soonest: Opening | null = null
  let soonestSeconds = Infinity

  for (const opening of openings) {
    if (!opening) continue

    const seconds = roughSeconds(opening.remaining)

    if (seconds < soonestSeconds) {
      soonest = opening
      soonestSeconds = seconds
    }
  }

  return soonest
}

// A path that also has a block or date opens at the later of its two locks.
function coinOpening(analysis: WalletAnalysis, coin: AgingCoin, tip: ChainTip): Opening | null {
  return soonestOpening(
    analysis.paths.map((path, pathIndex) => {
      if (path.older === null) return null

      const relative = relativeLockRemaining(coin, path.older, tip)
      const lock = relativeLockOf(path.older)

      if (!relative) return null
      if (path.after === null) return { pathIndex, lock, remaining: relative }

      const absolute = absoluteLockRemaining(path.after, tip)

      return {
        pathIndex,
        lock,
        remaining: roughSeconds(absolute) > roughSeconds(relative) ? absolute : relative,
      }
    }),
  )
}
