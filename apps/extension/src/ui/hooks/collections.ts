import { useEffect } from 'preact/hooks'
import {
  activeNetwork,
  activeWalletId,
  collectionsEnabled,
  snapshot,
  snapshotSyncedAt,
} from '../stores/app'
import { requestCollections } from '../stores/collections'

// A screen that shows collections asks for them as it opens and after every sync it sees. The
// service worker reads the API only when that is due.
export function useCollections(enabled = true): void {
  const walletId = activeWalletId.value
  const network = activeNetwork.value
  const collections = collectionsEnabled.value
  const syncedAt = snapshotSyncedAt.value
  const hasInscriptions = (snapshot.value?.inscriptions.length ?? 0) > 0

  useEffect(() => {
    if (enabled && syncedAt !== undefined && hasInscriptions) requestCollections()
  }, [enabled, hasInscriptions, walletId, network, collections, syncedAt])
}
