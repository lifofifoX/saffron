import type { CollectionSummary } from '@saffron/chain'
import type { CollectionGroup, SnapshotCollections, SnapshotInscription } from './wallet-types'

type Grouping = Pick<SnapshotCollections, 'members' | 'groups' | 'total' | 'unchecked'>

// A floor counts toward a value only when the collection sold in the last 30 days: a floor is what
// a seller asks, and without a sale nothing says anyone pays near it.
export function floorCounts({ floor, sales30d }: CollectionSummary): boolean {
  return floor !== null && sales30d >= 1
}

// The wallet's inscriptions by collection: the answers about the ones it holds, a group for each
// collection among them, and what the groups whose floors count are worth together.
export function groupedCollections(
  inscriptions: readonly SnapshotInscription[],
  answers: Readonly<Record<string, string | null>>,
  collections: ReadonlyMap<string, CollectionSummary>,
): Grouping {
  const members: Record<string, string | null> = {}
  const counts = new Map<string, number>()

  for (const { id } of inscriptions) {
    if (!Object.hasOwn(answers, id)) continue

    const slug = answers[id] ?? null

    members[id] = slug

    if (slug !== null) counts.set(slug, (counts.get(slug) ?? 0) + 1)
  }

  const groups = [...counts]
    .map(([slug, count]) => groupOf(collections.get(slug), slug, count))
    .sort((one, other) => (one.slug < other.slug ? -1 : 1))
  const total = groups.reduce((sum, group) => sum + BigInt(group.value ?? 0), 0n)

  return {
    members,
    groups,
    total: total.toString(),
    unchecked: inscriptions.length - Object.keys(members).length,
  }
}

// What a newer read of the wallet keeps of the API's answers: those about the inscriptions it
// still holds, counted and valued again.
export function carriedCollections(
  kept: SnapshotCollections | null,
  inscriptions: readonly SnapshotInscription[],
): SnapshotCollections | null {
  if (!kept) return null

  const described = new Map(kept.groups.map((group) => [group.slug, group]))

  return { ...kept, ...groupedCollections(inscriptions, kept.members, described) }
}

function groupOf(
  collection: CollectionSummary | undefined,
  slug: string,
  count: number,
): CollectionGroup {
  if (!collection) throw new Error(`Nothing describes the collection ${slug}`)

  const { name, floor, sales30d } = collection
  const value = floorCounts(collection) ? (BigInt(floor ?? 0) * BigInt(count)).toString() : null

  return { slug, name, floor, sales30d, count, value }
}
