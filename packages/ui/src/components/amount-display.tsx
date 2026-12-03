import { formatBitcoin } from '../format/amount'

// Exact to the sat with trailing zeros trimmed. The largest number on a screen, so it is set
// lighter and tighter than the amounts in rows. One that `shrinks` stands in a card that can be
// narrower than the popup's, as in a side panel, and is set smaller with it.
export function AmountDisplay({ sats, shrinks = false }: { sats: bigint; shrinks?: boolean }) {
  const shown = formatBitcoin(sats)
  const size = digitSize(shown.length)

  return (
    <span
      class={`${shrinks ? size.shrinking : size.fixed} leading-none font-medium tracking-[-0.04em] tabular-nums`}
    >
      {shown}
      <span class="ml-[7px] text-[15px] tracking-normal text-content-muted">BTC</span>
    </span>
  )
}

type DigitSize = { fixed: string; shrinking: string }

// The narrowest place a balance stands is the card on the extension's Home, where the ring of a
// slow sync turns beside it. Each size holds its longest amount there with the ring, up to ten
// million bitcoin, in the system's font, which is wider than Saffron's own. Inside its edge that
// card is 326 px wide in the popup, and 59 px of it are its padding and the unit. In a narrower
// one, its container, a size that shrinks keeps the share it has of the rest: 40 px of 267 is 0.15.
const digitSizes: Record<'short' | 'long' | 'longest', DigitSize> = {
  short: { fixed: 'text-[40px]', shrinking: 'text-[min(40px,(100cqi-59px)*0.15)]' },
  long: { fixed: 'text-[32px]', shrinking: 'text-[min(32px,(100cqi-59px)*0.12)]' },
  longest: { fixed: 'text-[26px]', shrinking: 'text-[min(26px,(100cqi-59px)*0.0975)]' },
}

function digitSize(digits: number): DigitSize {
  if (digits <= 11) return digitSizes.short
  if (digits <= 14) return digitSizes.long

  return digitSizes.longest
}
