import type { CollectionGroup } from '../../shared/wallet-types'

export const collectionSorts = ['value', 'name', 'count'] as const

export type CollectionSort = (typeof collectionSorts)[number]

export const collectionSortLabels: Record<CollectionSort, string> = {
  value: 'Value',
  name: 'Name',
  count: 'Count',
}

// Why a group has no value, in the words its row shows.
export function unvaluedReason({ floor }: CollectionGroup): string {
  return floor === null ? 'No floor price' : 'No sales in 30 days'
}

let nameCollator: Intl.Collator | null = null

function compareNames(first: string, second: string): number {
  nameCollator ??= new Intl.Collator()
  return nameCollator.compare(first, second)
}

// By value, the groups with none come last, the ones holding most first. Equal groups go by name.
export function sortCollections(
  groups: readonly CollectionGroup[],
  sort: CollectionSort,
): CollectionGroup[] {
  if (sort === 'name') {
    return [...groups].sort((first, second) => compareNames(first.name, second.name))
  }
  if (sort === 'count') {
    return [...groups].sort(
      (first, second) => second.count - first.count || compareNames(first.name, second.name),
    )
  }

  return groups
    .map((group) => ({ group, value: group.value === null ? null : BigInt(group.value) }))
    .sort(
      (first, second) =>
        compareValues(first.value, second.value) ||
        second.group.count - first.group.count ||
        compareNames(first.group.name, second.group.name),
    )
    .map(({ group }) => group)
}

function compareValues(first: bigint | null, second: bigint | null): number {
  if (first === null || second === null) return Number(first === null) - Number(second === null)

  return second > first ? 1 : second < first ? -1 : 0
}
