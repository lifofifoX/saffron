import { computed, signal } from '@preact/signals'
import { floorsAreCurrent } from '@saffron/chain'
import { collectionsApiFor } from '../../config/collections'
import { OperationError } from '../../messaging/client'
import { pageKeys } from '../../shared/storage-keys'
import type { SnapshotCollections } from '../../shared/wallet-types'
import { type CollectionSort, collectionSorts } from '../format/collection-order'
import { activeSyncTarget, appState, errorMessage, perform } from './app'

type RequestFailure = { target: string; message: string }

// Whether collections are read for the network shown: switched on, in a build that names an API.
const asking = computed(() => {
  const settings = appState.value?.settings

  return settings !== undefined && collectionsApiFor(settings, settings.network) !== null
})
const kept = computed(() => (asking.value ? (appState.value?.snapshot?.collections ?? null) : null))
const requestFailure = signal<RequestFailure | null>(null)
const requestsInFlight = signal(0)

// What the collections API last answered about the wallet shown, unless collections are switched
// off or its last read failed: then the inscriptions show as they do without it.
export const collections = computed(() => (kept.value?.failure === null ? kept.value : null))

// Why there are no collections to show, when a read failed and collections are still read. A
// failure of the request itself belongs to the wallet and network it was made for.
export const collectionsFailure = computed(() => {
  const failed = requestFailure.value

  if (!asking.value) return null

  return (
    (failed?.target === activeSyncTarget.value ? failed.message : null) ??
    kept.value?.failure ??
    null
  )
})

export const readingCollections = computed(() => requestsInFlight.value > 0)

// Floors show as values only while they are current, however long the popup has stood open.
export function valuesAreCurrent({ asOf }: SnapshotCollections): boolean {
  return floorsAreCurrent(asOf, Date.now() / 1_000)
}

// Asks the service worker to read the collections API if that is due. What it reads arrives with
// the snapshot. A lock or another wallet is the page's to follow, as after any operation.
export async function requestCollections(): Promise<void> {
  const asked = activeSyncTarget.value

  if (!asked || !asking.value) return

  requestsInFlight.value += 1

  try {
    await perform('collections.refresh', null)

    if (requestFailure.value?.target === asked) requestFailure.value = null
  } catch (error) {
    if (error instanceof OperationError && error.code) return

    requestFailure.value = { target: asked, message: errorMessage(error) }
  } finally {
    requestsInFlight.value -= 1
  }
}

// The order the collections were last shown in, kept in the pages' localStorage like the coins'.
export function storedCollectionSort(): CollectionSort {
  const stored = localStorage.getItem(pageKeys.collectionSort)

  return collectionSorts.find((candidate) => candidate === stored) ?? 'value'
}

export function storeCollectionSort(sort: CollectionSort): void {
  localStorage.setItem(pageKeys.collectionSort, sort)
}
