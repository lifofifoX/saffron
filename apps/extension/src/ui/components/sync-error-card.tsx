import { syncError, syncing, syncWallet } from '../stores/app'
import { ErrorCard } from './error-card'

export function SyncErrorCard() {
  const message = syncError.value

  if (!message) return null

  return (
    <ErrorCard
      label="Sync failed"
      title="Saffron couldn't sync this wallet"
      message={message}
      testId="sync-error"
      retrying={syncing.value}
      onRetry={syncWallet}
    />
  )
}
