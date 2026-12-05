import { type Signal, useSignal } from '@preact/signals'
import { Button } from '@saffron/ui'
import type { ActivityEntry } from '../../../../shared/wallet-types'
import { CoinAmount } from '../../../components/coin-row'
import {
  activityDirection,
  activityDirectionLabels,
  activityPending,
  activityWhen,
} from '../../../format/activity'
import {
  activityError,
  activityLoading,
  listedActivity,
  loadMoreActivity,
} from '../../../stores/activity'
import { ActivityMark } from './activity-mark'
import { ActivitySheet } from './activity-sheet'
import { homeListClass, homeRowClass, homeRowItemClass } from './home-row'

// The wallet's transactions, newest first: the last sync's, and under them the older ones Load
// more has read, a page at a time, back to the wallet's first.
export function ActivityTab() {
  const { activity, more } = listedActivity.value
  const loading = activityLoading.value
  const error = activityError.value
  const openedTxid = useSignal<string | null>(null)
  const now = Date.now()

  if (activity.length === 0 && !more) {
    return <p class="py-10 text-center text-sm text-content-muted">No transactions yet.</p>
  }

  return (
    <div class="flex flex-col gap-2">
      <ul class={homeListClass} aria-label="Activity">
        {activity.map((entry) => {
          const direction = activityDirection(entry)
          const received = direction === 'received'
          const pending = activityPending(entry)

          return (
            <li key={entry.txid} class={homeRowItemClass}>
              <button
                type="button"
                onClick={() => {
                  openedTxid.value = entry.txid
                }}
                data-testid={`activity-${entry.txid}`}
                class={homeRowClass}
              >
                <ActivityMark direction={direction} />
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="text-sm font-medium">{activityDirectionLabels[direction]}</span>
                  <span
                    class={`text-xs ${pending ? 'font-medium text-warning' : 'text-content-muted'}`}
                    data-testid="activity-when"
                  >
                    {activityWhen(entry, now)}
                  </span>
                </span>
                <CoinAmount
                  sats={BigInt(entry.netValue)}
                  signed
                  textClass={`text-sm ${received ? 'text-success' : ''}`}
                />
              </button>
            </li>
          )
        })}
      </ul>
      {more && (
        <Button
          variant="secondary"
          size="small"
          fullWidth
          loading={loading}
          onClick={loadMoreActivity}
        >
          Load more
        </Button>
      )}
      {error !== null && (
        <p role="alert" class="text-center text-xs text-danger">
          {error}
        </p>
      )}
      <OpenedActivitySheet openedTxid={openedTxid} activity={activity} />
    </div>
  )
}

// Isolated so opening or closing a transaction's sheet does not re-render every activity row.
function OpenedActivitySheet({
  openedTxid,
  activity,
}: {
  openedTxid: Signal<string | null>
  activity: readonly ActivityEntry[]
}) {
  const txid = openedTxid.value
  const opened = txid ? (activity.find((entry) => entry.txid === txid) ?? null) : null

  return (
    <ActivitySheet
      entry={opened}
      onClose={() => {
        openedTxid.value = null
      }}
    />
  )
}
