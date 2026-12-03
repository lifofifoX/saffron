import type { ComponentChildren } from 'preact'
import { CoinAmount } from './coin-row'

type AmountHeadingProps = {
  mark: ComponentChildren // what the row led with: a coin's square, a transaction's arrow
  sats: bigint
  signed?: boolean
  amountClass?: string // the amount's colour, where it tells something
  aside?: ComponentChildren // beside the amount, like a coin's lock
  children?: ComponentChildren // one line under the amount
}

// How a sheet about one coin or transaction opens: the row's mark, then the amount to the sat as
// the row shows it, with no unit. The amount's box is cut to its digits, so the mark and what sits
// beside the amount centre on the digits, not on the line around them.
export function AmountHeading({
  mark,
  sats,
  signed = false,
  amountClass = '',
  aside,
  children,
}: AmountHeadingProps) {
  return (
    <div class="flex items-center gap-3">
      {mark}
      <div class="flex min-w-0 flex-col gap-2">
        <h2 class="flex items-center gap-2">
          <CoinAmount
            sats={sats}
            signed={signed}
            textClass={`text-2xl tracking-tight [text-box:trim-both_cap_alphabetic] ${amountClass}`}
          />
          {aside}
        </h2>
        {children}
      </div>
    </div>
  )
}
