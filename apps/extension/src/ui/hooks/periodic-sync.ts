import { useLayoutEffect } from 'preact/hooks'
import { browsingSyncMilliseconds, maximumSyncAgeMilliseconds } from '../../shared/sync-age'
import { activeWallet, appState, syncWallet } from '../stores/app'

const sendingSyncMilliseconds = (maximumSyncAgeMilliseconds * 2) / 3

// Screens that build a send sync well within the age a send accepts, so Review never waits, and
// Receive syncs as often, so a payment shows soon after it is sent. A page out of sight, such as a
// Ledger tab left open, skips its turns, and syncs when it's back if it skipped one.
export const syncIntervals = {
  browsing: browsingSyncMilliseconds,
  sending: sendingSyncMilliseconds,
  receiving: sendingSyncMilliseconds,
}

// A screen kept on the page behind another takes no turns, and syncs as it comes back in front.
export function usePeriodicSync(purpose: keyof typeof syncIntervals, inFront = true): void {
  const walletId = activeWallet.value?.id
  const network = appState.value?.settings.network
  const intervalMilliseconds = syncIntervals[purpose]

  // The first sync starts as the screen mounts, not a paint later, which an effect waits for.
  useLayoutEffect(() => {
    if (!inFront) return

    let skippedTurn = false

    const turn = () => {
      if (document.hidden) {
        skippedTurn = true
        return
      }

      syncWallet()
    }

    syncWallet()

    let interval = setInterval(turn, intervalMilliseconds)

    // The turns start over from this sync, so one doesn't land right after it.
    const backInSight = () => {
      if (document.hidden || !skippedTurn) return

      skippedTurn = false
      clearInterval(interval)
      interval = setInterval(turn, intervalMilliseconds)
      syncWallet()
    }

    document.addEventListener('visibilitychange', backInSight)

    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', backInSight)
    }
  }, [walletId, network, intervalMilliseconds, inFront])
}
