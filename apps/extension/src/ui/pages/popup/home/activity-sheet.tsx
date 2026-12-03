import {
  Button,
  CopyIconButton,
  ExplorerIconLink,
  ExplorerLink,
  formatFeeRate,
  shortTransactionId,
  transactionUrl,
} from '@saffron/ui'
import type { ActivityEntry, PendingBump, StuckBump } from '../../../../shared/wallet-types'
import { AmountHeading } from '../../../components/amount-heading'
import { Fact, FactList } from '../../../components/fact-list'
import { Sheet } from '../../../components/sheet'
import {
  activityDirection,
  activityDirectionLabels,
  activityPending,
} from '../../../format/activity'
import { bumpTitles } from '../../../format/fee-bump'
import { formatDateTime } from '../../../format/time'
import { snapshot } from '../../../stores/app'
import { navigate } from '../../../stores/navigation'
import { ActivityMark } from './activity-mark'

type ActivitySheetProps = {
  entry: ActivityEntry | null // closed without one
  onClose: () => void
}

// One transaction in full: what it moved, where it stands on chain, its ID, and for a pending one
// Saffron can bump, how.
export function ActivitySheet({ entry, onClose }: ActivitySheetProps) {
  const direction = entry ? activityDirection(entry) : null

  return (
    <Sheet
      open={entry !== null}
      title={direction ? activityDirectionLabels[direction] : 'Transaction'}
      heading={
        entry && direction ? (
          <AmountHeading
            mark={<ActivityMark direction={direction} size="heading" />}
            sats={BigInt(entry.netValue)}
            signed
            amountClass={direction === 'received' ? 'text-success' : ''}
          >
            <span class="text-xs text-content-muted">{activityDirectionLabels[direction]}</span>
          </AmountHeading>
        ) : undefined
      }
      onClose={onClose}
    >
      {entry && <ActivityDetails key={entry.txid} entry={entry} onClose={onClose} />}
    </Sheet>
  )
}

function ActivityDetails({ entry, onClose }: { entry: ActivityEntry; onClose: () => void }) {
  const network = snapshot.value?.network
  const pending = activityPending(entry)
  const confirmedAt = pending ? null : entry.blockTime
  const explorerUrl = network ? transactionUrl(network, entry.txid) : null

  return (
    <div class="flex flex-col gap-4 pt-1">
      <FactList>
        {pending ? (
          <>
            <Fact label="Status">
              <span class="font-medium text-warning">Pending</span>
            </Fact>
            {entry.bump && (
              <Fact label="Fee rate">
                <span class="tabular-nums" data-testid="activity-fee-rate">
                  {formatFeeRate(entry.bump.feeRate)}
                </span>
              </Fact>
            )}
          </>
        ) : (
          <>
            {entry.blockHeight !== null && (
              <Fact label="Block">
                <span class="font-medium tabular-nums">
                  {entry.blockHeight.toLocaleString('en-US')}
                </span>
              </Fact>
            )}
            <Fact label="Confirmations">
              <span class="tabular-nums">{entry.confirmations.toLocaleString('en-US')}</span>
            </Fact>
            {confirmedAt !== null && (
              <Fact label="Time">
                <span>{formatDateTime(confirmedAt)}</span>
              </Fact>
            )}
          </>
        )}
        <Fact label="Transaction">
          <span class="truncate font-mono text-[12.5px]" title={entry.txid}>
            <ExplorerLink url={explorerUrl} icon={false}>
              {shortTransactionId(entry.txid)}
            </ExplorerLink>
          </span>
          <span class="ml-1 -mr-1 flex shrink-0 items-center gap-0.5">
            <CopyIconButton value={entry.txid} label="Copy transaction ID" />
            <ExplorerIconLink url={explorerUrl} />
          </span>
        </Fact>
      </FactList>

      {pending && entry.bump && (
        <BumpChoices txid={entry.txid} bump={entry.bump} onClose={onClose} />
      )}
    </div>
  )
}

// A send Saffron built, sped up or cancelled in place, or a transaction paying the wallet, sped up
// with a child.
function BumpChoices({
  txid,
  bump,
  onClose,
}: {
  txid: string
  bump: PendingBump
  onClose: () => void
}) {
  const open = (kind: StuckBump) => {
    onClose()
    navigate({ name: 'bump', kind, txid })
  }

  return (
    <>
      <p class="text-[13px] leading-relaxed text-content-muted" data-testid="activity-bump-note">
        {bump.withParent
          ? 'Includes the transaction it pays for. A higher fee gets them into a block sooner.'
          : `A higher fee gets this ${bump.cancellable ? 'send' : 'transaction'} into a block sooner.`}
      </p>
      {bump.cancellable ? (
        <div class="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => open('cancel')}>
            {bumpTitles.cancel}
          </Button>
          <Button onClick={() => open(bump.speedUp)}>{bumpTitles[bump.speedUp]}</Button>
        </div>
      ) : (
        <Button fullWidth onClick={() => open(bump.speedUp)}>
          {bumpTitles[bump.speedUp]}
        </Button>
      )}
    </>
  )
}
