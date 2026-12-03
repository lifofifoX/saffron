import { type CoinSort, coinSortLabels, coinSorts } from '../format/coin-order'
import { SortMenu } from './sort-menu'

export function CoinSortMenu({
  sort,
  onSort,
}: {
  sort: CoinSort
  onSort: (sort: CoinSort) => void
}) {
  return (
    <SortMenu
      label="Sort coins"
      sorts={coinSorts}
      labels={coinSortLabels}
      sort={sort}
      onSort={onSort}
    />
  )
}
