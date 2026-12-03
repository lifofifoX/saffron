import { AmountDisplay, groupClass, inscriptionNoun, placeholderClass } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import type { CoinTotals } from '../../spend/spending'
import { BitcoinAmount } from './bitcoin-amount'

type WalletBalanceProps = {
  totals: CoinTotals | null // null until the first read
  children: ComponentChildren // the actions beside the total
}

// Two-tier balance surface: total balance and primary actions on top, with an inset breakdown band
// below whenever part of the balance is protected or pending.
export function WalletBalance({ totals, children }: WalletBalanceProps) {
  const parts = totals && totals.available !== totals.total ? partsOf(totals) : []

  return (
    <section aria-label="Balance" class={`overflow-hidden ${groupClass}`}>
      <div class="flex flex-wrap items-center justify-between gap-x-5 gap-y-4 px-5 py-5 sm:px-6">
        <div class="flex min-w-0 flex-col gap-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-[11.5px] font-medium tracking-wider text-content-faint uppercase">
              Total balance
            </span>
            {totals && totals.coinCount > 0 && (
              <span
                class="rounded-[5px] border border-line bg-sub-band px-1.5 py-0.5 font-mono text-[11px] text-content-muted tabular-nums"
                data-testid="wallet-coins"
              >
                {totals.coinCount} {totals.coinCount === 1 ? 'coin' : 'coins'}
                {totals.inscriptionCount > 0 &&
                  `, ${totals.inscriptionCount.toLocaleString('en-US')} ${inscriptionNoun(totals.inscriptionCount)}`}
              </span>
            )}
          </div>
          <div data-testid="total-balance" class="flex min-h-10 items-center">
            {totals ? (
              <AmountDisplay sats={totals.total} />
            ) : (
              <span class={`h-10 w-52 ${placeholderClass}`} />
            )}
          </div>
        </div>
        <div class="flex shrink-0 flex-wrap items-center gap-2">{children}</div>
      </div>

      {parts.length > 0 && (
        <dl class="flex flex-wrap gap-x-7 gap-y-2 border-t border-line bg-sub-band px-5 py-3 text-[13px] sm:px-6">
          {parts.map((part) => (
            <div key={part.label} class="flex items-center gap-2">
              <span class={`size-[7px] shrink-0 rounded-full ${part.dot}`} aria-hidden="true" />
              <dt class="text-content-muted">{part.label}</dt>
              <dd class="font-semibold text-content" data-testid={part.testId}>
                <BitcoinAmount sats={part.sats} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

type BalancePart = { label: string; dot: string; sats: bigint; testId: string }

// What is available always, and what is protected or pending when there is any.
function partsOf(totals: CoinTotals): BalancePart[] {
  const parts: BalancePart[] = [
    { label: 'Available', dot: 'bg-bitcoin', sats: totals.available, testId: 'available-balance' },
    { label: 'Protected', dot: 'bg-ordinals', sats: totals.protected, testId: 'protected-balance' },
    { label: 'Pending', dot: 'bg-warning', sats: totals.pending, testId: 'pending-balance' },
  ]

  return parts.filter((part) => part.label === 'Available' || part.sats > 0n)
}
