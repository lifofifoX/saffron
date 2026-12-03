import {
  Button,
  describeKeptCoins,
  describeOpeningCoins,
  describeOpeningEstimate,
  Notice,
  refreshExplanation,
} from '@saffron/ui'
import type { RefreshNotice as SnapshotRefresh } from '../../../../shared/wallet-types'
import { snapshot } from '../../../stores/app'
import { navigate } from '../../../stores/navigation'

export const portalRefreshMessage = 'Refresh with your cosigners in the portal.'
export const othersRefreshMessage = 'Your cosigners can refresh them in the portal.'

const keptReasons = 'inscriptions, the protected address or your lock'

// Where a refresh happens when this seed can't make it alone.
export function elsewhereMessage(refresh: SnapshotRefresh): string {
  return refresh.holdsRefreshKey ? portalRefreshMessage : othersRefreshMessage
}

// Coins another spend path can move soon, and the send that starts the wait again.
// Refresh is offered only when some of those coins are ones Send can spend.
export function RefreshNotice() {
  const refresh = snapshot.value?.refresh

  if (!refresh) return null

  const { pathIndex } = refresh
  const tipHeight = snapshot.value?.tipHeight
  const estimate = describeOpeningEstimate(refresh.soonest)
  const sendable = refresh.keptCount < refresh.coinCount

  return (
    <section aria-label="Timelocks" class="flex flex-col gap-2" data-testid="refresh-notice">
      <Notice tone="warning">
        <p>
          {describeOpeningCoins(
            BigInt(refresh.value),
            refresh.coinCount,
            refresh.soonest,
            tipHeight,
          )}{' '}
          {refreshExplanation}
        </p>
        {estimate && <p class="mt-0.5 text-content-muted">{estimate}</p>}
        {refresh.keptCount > 0 && (
          <p class="mt-1.5">
            {describeKeptCoins(refresh.keptCount, refresh.coinCount, keptReasons)} Refresh an
            inscription by sending it to your protected address from its page.
          </p>
        )}
        {pathIndex === null && <p class="mt-1.5">{elsewhereMessage(refresh)}</p>}
      </Notice>
      {pathIndex !== null && sendable && (
        <Button
          size="small"
          variant="secondary"
          onClick={() => navigate({ name: 'refresh', pathIndex })}
        >
          Refresh
        </Button>
      )}
    </section>
  )
}
