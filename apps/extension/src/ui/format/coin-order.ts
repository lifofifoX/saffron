import type { SnapshotUtxo } from '../../shared/wallet-types'

export type CoinLane = 'payment' | 'ordinals'

export const coinSorts = ['newest', 'oldest', 'largest', 'smallest'] as const

export type CoinSort = (typeof coinSorts)[number]

export const coinSortLabels: Record<CoinSort, string> = {
  newest: 'Newest',
  oldest: 'Oldest',
  largest: 'Largest',
  smallest: 'Smallest',
}

// Change counts as payment: both are where Send spends from.
export function laneOf(utxo: SnapshotUtxo): CoinLane {
  return utxo.role === 'ordinals' ? 'ordinals' : 'payment'
}

export type SendGroup = 'available' | 'protected'

// Send's two lists: the ones a rule or the user's lock keeps out of sends, and the rest.
export function sendGroupOf(utxo: SnapshotUtxo): SendGroup {
  return utxo.protectionReasons.length > 0 ? 'protected' : 'available'
}

// Send picks neither a protected coin nor a pending one itself, so a pick by hand needs the sheet
// that says what it holds, or that nobody knows yet.
export function needsPickSheet(utxo: SnapshotUtxo): boolean {
  return sendGroupOf(utxo) === 'protected' || utxo.pending
}

// Age reads from confirmations, so a pending coin is the newest. Equal coins keep the snapshot's
// order.
export function sortCoins(utxos: readonly SnapshotUtxo[], sort: CoinSort): SnapshotUtxo[] {
  if (sort === 'newest') {
    return [...utxos].sort((first, second) => first.confirmations - second.confirmations)
  }

  if (sort === 'oldest') {
    return [...utxos].sort((first, second) => second.confirmations - first.confirmations)
  }

  const direction = sort === 'largest' ? -1 : 1

  return utxos
    .map((utxo) => ({ utxo, value: BigInt(utxo.value) }))
    .sort((first, second) =>
      first.value === second.value ? 0 : first.value < second.value ? -direction : direction,
    )
    .map(({ utxo }) => utxo)
}
