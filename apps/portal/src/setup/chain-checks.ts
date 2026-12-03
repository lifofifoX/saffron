import { absoluteLockOf, absoluteLockReached, type ChainTip } from '@saffron/core'
import type { WalletAnalysis } from '@saffron/miniscript'
import { describeUtcTime } from '@saffron/ui'
import type { SetupEvent } from '../events/wallet-events'

// Whoever set the wallet up wrote its heights, so each member holds them to their own Esplora's
// tip.
export function chainProblem(setup: SetupEvent, tip: ChainTip): string | null {
  if (setup.createdAtHeight <= tip.tipHeight) return null

  return `The setup says it was made at block ${blockNumber(setup.createdAtHeight)}, but the chain is at block ${blockNumber(tip.tipHeight)}`
}

// A block or date that has passed lets its path spend at once, or once each coin's own wait is
// over where the path has one. That's how an inheritance path opens in time, so the wallet still
// works, but before anyone funds it the members are told, of a path that spends at once first.
export function openedLockWarning(analysis: WalletAnalysis, tip: ChainTip): string | null {
  const opened = analysis.paths.filter(
    (path) => path.after !== null && absoluteLockReached(path.after, tip),
  )
  const path = opened.find(({ older }) => older === null) ?? opened[0]

  if (!path || path.after === null) return null

  const lock = absoluteLockOf(path.after)
  const passed =
    lock.kind === 'time' ? describeUtcTime(lock.time) : `Block ${blockNumber(lock.height)}`
  const spends =
    path.older === null ? 'can spend now' : "can spend each coin once that coin's own wait is over"

  return `${passed} has passed, so a path that waits for it ${spends}. If nobody has sent coins here yet, check that this is meant.`
}

function blockNumber(height: number): string {
  return height.toLocaleString('en-US')
}
