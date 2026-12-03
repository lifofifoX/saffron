import { type RelativeLock, roughSeconds } from '@saffron/core'
import { formatBitcoin } from './amount'
import { describeBlockWait } from './blocks-from-now'
import { describeRelativeLock } from './spend-conditions'

// How Saffron and the portal warn about coins another spend path can soon move.

export const refreshExplanation =
  'Refresh sends them back to this wallet, which starts the wait again.'

export function describeOpeningCoins(
  value: bigint,
  coinCount: number,
  soonest: RelativeLock,
  tipHeight?: number | null,
): string {
  const coins = `${formatBitcoin(value)} BTC in ${coinCount === 1 ? 'one coin' : `${coinCount} coins`}`

  if (roughSeconds(soonest) === 0) return `${coins} can already move along another spend path.`

  return `${coins} can move along another spend path ${openingWhen(soonest, tipHeight)}.`
}

// Why some of those coins stay out of a refresh, with each app's own reasons.
export function describeKeptCoins(keptCount: number, coinCount: number, reasons: string): string {
  const kept =
    keptCount === coinCount ? 'They are' : keptCount === 1 ? 'One is' : `${keptCount} are`

  return `${kept} kept out of bitcoin sends, for ${reasons}, so Refresh leaves them out.`
}

export function describeCoinOpening(wait: RelativeLock, tipHeight?: number | null): string {
  if (roughSeconds(wait) === 0) return 'Another spend path can already move this coin.'

  return `Another spend path can move this coin ${openingWhen(wait, tipHeight)}.`
}

// Rough wall-clock subtext for a block-counted opening wait; null for clock locks and open coins.
export function describeOpeningEstimate(wait: RelativeLock): string | null {
  if (wait.kind !== 'blocks' || wait.blocks <= 0) return null

  return describeBlockWait(wait.blocks)
}

function openingWhen(wait: RelativeLock, tipHeight?: number | null): string {
  if (wait.kind === 'blocks' && tipHeight != null) {
    const height = (tipHeight + wait.blocks).toLocaleString('en-US')

    return `at block ${height} (in ${describeRelativeLock(wait)})`
  }

  return `in ${describeRelativeLock(wait)}`
}
