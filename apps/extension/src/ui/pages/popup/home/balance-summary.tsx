import { AmountDisplay, formatBitcoin, groupClass, placeholderClass } from '@saffron/ui'
import { useEffect } from 'preact/hooks'
import type { Balances } from '../../../../shared/wallet-types'
import { SyncIndicator } from '../../../components/sync-indicator'
import { markOnce } from '../../../performance-marks'
import { snapshot } from '../../../stores/app'

type BalancePartName = 'available' | 'pending' | 'protected'

type BalancePart = { name: BalancePartName; sats: bigint }

const partLabels: Record<BalancePartName, string> = {
  available: 'Available',
  pending: 'Pending',
  protected: 'Protected',
}

// Each part's dot, in the colour of what it says: bitcoin to spend, what waits, what is kept.
const partDots: Record<BalancePartName, string> = {
  available: 'bg-bitcoin',
  pending: 'bg-warning',
  protected: 'bg-success',
}

// The total on a card, and under it a cell for what can be spent now, beside one each for what is
// pending or protected while there is some, so nobody reads an unconfirmed payment as received. A
// total that can all be spent stands alone.
export function BalanceSummary() {
  const balances = snapshot.value?.balances
  const parts = balances ? shownParts(balances) : []

  useEffect(() => {
    if (balances) markOnce('saffron:balance-rendered')
  }, [Boolean(balances)])

  return (
    <section
      aria-label="Balance"
      data-testid="amount-card"
      class={`@container shrink-0 overflow-hidden ${groupClass}`}
    >
      <div class="flex min-h-[100px] items-center">
        <div class="min-w-0 max-w-full py-4 pr-1 pl-[18px]">
          <h2 class="text-xs font-medium text-content-muted">Total balance</h2>
          <div
            class={`mt-2 flex flex-wrap gap-x-2 [&>[role=status]]:min-w-3 ${balances ? 'items-baseline' : 'items-center'}`}
          >
            <div
              data-testid="total-balance"
              class="flex h-10 max-w-full items-center whitespace-nowrap"
            >
              {balances ? (
                <AmountDisplay sats={BigInt(balances.total)} shrinks />
              ) : (
                <span class={`h-9 w-56 ${placeholderClass}`} />
              )}
            </div>
            <SyncIndicator />
          </div>
        </div>
      </div>

      {parts.length > 0 && (
        <dl class="balance-parts -ml-px flex flex-wrap">
          {parts.map((part) => (
            <BalanceCell key={part.name} part={part} />
          ))}
        </dl>
      )}
    </section>
  )
}

// Dust that isn't protected is in the total and in no part, so a total with nothing pending or
// protected can still hold more than can be spent, and then what can be spent shows by itself.
function shownParts(balances: Balances): BalancePart[] {
  const available = BigInt(balances.available)

  if (available === BigInt(balances.total)) return []

  const parts: BalancePart[] = [
    { name: 'available', sats: available },
    { name: 'pending', sats: BigInt(balances.pending) },
    { name: 'protected', sats: BigInt(balances.protected) },
  ]

  return parts.filter((part) => part.name === 'available' || part.sats > 0n)
}

// The cells share their row evenly, and one whose amount needs more width takes it from the rest.
// Three amounts under ten bitcoin share a row to the sat. Longer ones leave the last cell a row of
// its own, so each shows whole whatever the computer's font. A cell draws the hairlines over it
// and before it, and the card cuts off the one before a row's first cell. What cuts can shrink
// in Home's column, so the card is kept from it.
function BalanceCell({ part }: { part: BalancePart }) {
  return (
    <div class="flex min-w-max flex-1 flex-col gap-px border-t border-l border-line pt-2 pr-1 pb-2.5 pl-4">
      <dt class="flex items-center gap-1.5 text-xs text-content-muted">
        <span class={`size-1.5 shrink-0 rounded-full ${partDots[part.name]}`} aria-hidden="true" />
        {partLabels[part.name]}
      </dt>
      <dd
        class={`flex h-5 items-center text-sm font-semibold tabular-nums ${part.name === 'pending' ? 'text-warning' : ''}`}
        data-testid={`${part.name}-balance`}
      >
        {formatBitcoin(part.sats)}
      </dd>
    </div>
  )
}
