import { collectionsFailure, readingCollections, requestCollections } from '../stores/collections'
import { ErrorCard } from './error-card'

// Shown over the inscriptions, which still list without their collections.
export function CollectionsErrorCard() {
  const message = collectionsFailure.value

  if (!message) return null

  return (
    <ErrorCard
      label="Collections failed"
      title="Saffron couldn't read collections"
      message={message}
      testId="collections-error"
      retrying={readingCollections.value}
      onRetry={requestCollections}
    />
  )
}
