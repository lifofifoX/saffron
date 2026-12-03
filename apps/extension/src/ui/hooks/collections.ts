import { useEffect } from 'preact/hooks'
import { appState, snapshot } from '../stores/app'
import { requestCollections } from '../stores/collections'

// A screen that shows collections asks for them as it opens and after every sync it sees. The
// service worker reads the API only when that is due.
export function useCollections(enabled = true): void {
  const state = appState.value
  const syncedAt = snapshot.value?.syncedAt
  const hasInscriptions = (snapshot.value?.inscriptions.length ?? 0) > 0

  useEffect(() => {
    if (enabled && syncedAt !== undefined && hasInscriptions) requestCollections()
  }, [
    enabled,
    hasInscriptions,
    state?.activeWalletId,
    state?.settings.network,
    state?.settings.collections,
    syncedAt,
  ])
}
