import { signal } from '@preact/signals'
import { pageKeys } from '../../shared/storage-keys'
import { type CoinLane, type CoinSort, coinSorts } from '../format/coin-order'

// The Coins tab opens on payment coins each time the popup does, and keeps the order the user
// chose last, in the pages' localStorage like Home's tab.
export const coinLane = signal<CoinLane>('payment')

export function storedCoinSort(): CoinSort {
  const stored = localStorage.getItem(pageKeys.coinSort)

  return coinSorts.find((candidate) => candidate === stored) ?? 'newest'
}

export function storeCoinSort(sort: CoinSort): void {
  localStorage.setItem(pageKeys.coinSort, sort)
}
