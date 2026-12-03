import { formatBitcoin } from '@saffron/ui'

type BitcoinAmountProps = {
  sats: bigint
  unit?: boolean
  class?: string
}

// Exact to the sat with trailing zeros trimmed.
export function BitcoinAmount({ sats, unit = true, class: className = '' }: BitcoinAmountProps) {
  return (
    <span class={`tabular-nums ${className}`}>
      {formatBitcoin(sats)}
      {unit && <span class="ml-1 text-[0.8em] font-medium text-content-muted">BTC</span>}
    </span>
  )
}
