import { inscriptionNoun } from '@saffron/ui'
import { useMemo, useState } from 'preact/hooks'
import type {
  CollectionGroup,
  SnapshotCollections,
  SnapshotInscription,
} from '../../../../shared/wallet-types'
import { CollectionsErrorCard } from '../../../components/collections-error-card'
import { InscriptionGrid } from '../../../components/inscription-grid'
import { elsewhereMessage, nothingOnPrimaryMessage } from '../../../format/coins-elsewhere'
import { type CollectionSort, sortCollections } from '../../../format/collection-order'
import { moreInscriptionsMessage } from '../../../format/inscriptions'
import { useCollections } from '../../../hooks/collections'
import { useFirstRows } from '../../../hooks/first-rows'
import { useScreenPlace } from '../../../hooks/screen-place'
import {
  storeCollectionSort,
  storedCollectionSort,
  valuesAreCurrent,
} from '../../../stores/collections'
import { listedCollections, listedInscriptions } from '../../../stores/inscriptions'
import { CollectionBar, CollectionRows, type HeldOfCollection } from './collection-list'

type Row =
  | { kind: 'collection'; group: CollectionGroup }
  | { kind: 'inscription'; inscription: SnapshotInscription }

// Home offers this tab only while the wallet holds an inscription (`offeredHomeTabs`), and it
// lists those on the primary ordinals address unless Settings lists every address's
// (`listedInscriptions`). With collections read, each one listed is a row, over the inscriptions
// in none. Without them, switched off or not read, every inscription is a tile, as the ones in no
// collection are.
export function InscriptionsTab() {
  const [sort, setSort] = useState<CollectionSort>(storedCollectionSort)
  const { inscriptions, elsewhere, beyond } = listedInscriptions.value
  const kept = listedCollections.value
  const grouped = kept?.groups.length ? kept : null
  const valued = grouped !== null && valuesAreCurrent(grouped)
  const rows = useMemo(
    () => (grouped ? rowsOf(grouped, inscriptions, sort) : tilesOf(inscriptions)),
    [grouped, inscriptions, sort],
  )
  const { shown, showAll } = useFirstRows(rows, sort)
  const { groups, tiles } = useMemo(() => splitRows(shown), [shown])
  const held = useMemo(
    () => (grouped ? heldOf(grouped, inscriptions) : null),
    [grouped, inscriptions],
  )
  const inFront = useScreenPlace() === 'front'

  useCollections(inFront)

  return (
    <div class="flex flex-col gap-4 pt-1.5">
      <CollectionsErrorCard />
      {grouped && (
        <div class="flex flex-col gap-2">
          <CollectionBar
            collections={grouped}
            valued={valued}
            sort={sort}
            onSort={(next) => {
              storeCollectionSort(next)
              setSort(next)
            }}
          />
          {grouped.unchecked > 0 && (
            <p class="text-xs text-warning" data-testid="unchecked-inscriptions">
              {uncheckedMessage(grouped.unchecked)}
            </p>
          )}
          {held && <CollectionRows groups={groups} held={held} valued={valued} />}
        </div>
      )}
      {grouped && tiles.length > 0 && <h3 class="text-[13px] font-medium">Other inscriptions</h3>}
      {tiles.length > 0 && <InscriptionGrid inscriptions={tiles} />}
      {showAll}
      {beyond > 0 && (
        <p class="text-center text-xs text-content-muted">{moreInscriptionsMessage(beyond)}</p>
      )}
      {inscriptions.length === 0 && elsewhere > 0 && (
        <p class="pt-6 text-center text-sm text-content-muted">{nothingOnPrimaryMessage}</p>
      )}
      {elsewhere > 0 && (
        <p
          class="text-center text-xs text-balance text-content-muted"
          data-testid="inscriptions-elsewhere"
        >
          {elsewhereMessage(elsewhere)}
        </p>
      )}
    </div>
  )
}

function uncheckedMessage(count: number): string {
  return `Leaves out ${count.toLocaleString('en-US')} ${inscriptionNoun(count)} Saffron hasn't checked yet.`
}

function splitRows(rows: readonly Row[]): {
  groups: CollectionGroup[]
  tiles: SnapshotInscription[]
} {
  const groups: CollectionGroup[] = []
  const tiles: SnapshotInscription[] = []

  for (const row of rows) {
    if (row.kind === 'collection') groups.push(row.group)
    else tiles.push(row.inscription)
  }

  return { groups, tiles }
}

function tilesOf(inscriptions: readonly SnapshotInscription[]): Row[] {
  return inscriptions.map((inscription) => ({ kind: 'inscription', inscription }))
}

// The collections in the order chosen, then the inscriptions in none of them.
function rowsOf(
  { groups, members }: SnapshotCollections,
  inscriptions: readonly SnapshotInscription[],
  sort: CollectionSort,
): Row[] {
  return [
    ...sortCollections(groups, sort).map((group): Row => ({ kind: 'collection', group })),
    ...tilesOf(inscriptions.filter(({ id }) => (members[id] ?? null) === null)),
  ]
}

// By slug, the first inscription the wallet lists of each collection, and whether any of them is
// on a payment address.
function heldOf(
  { members }: SnapshotCollections,
  inscriptions: readonly SnapshotInscription[],
): Map<string, HeldOfCollection> {
  const held = new Map<string, HeldOfCollection>()

  for (const inscription of inscriptions) {
    const slug = members[inscription.id]

    if (!slug) continue

    const { cover, onPayment } = held.get(slug) ?? { cover: inscription, onPayment: false }

    held.set(slug, { cover, onPayment: onPayment || !inscription.protected })
  }

  return held
}
