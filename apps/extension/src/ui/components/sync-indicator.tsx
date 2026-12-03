import { Spinner } from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import { syncing } from '../stores/app'

export const quietSyncMilliseconds = 1_000

// Most syncs finish before anyone would notice, so only a slow one shows a mark: a small ring that
// turns, which reads as work under way where a dot read as a stray mark.
export function SyncIndicator() {
  const active = syncing.value
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (!active) {
      setShown(false)
      return
    }

    const timer = setTimeout(() => setShown(true), quietSyncMilliseconds)

    return () => clearTimeout(timer)
  }, [active])

  return (
    <span role="status" class="flex text-content-muted" title={shown ? 'Syncing' : undefined}>
      {shown && (
        <>
          <span class="flex transition-opacity duration-500 starting:opacity-0">
            <Spinner size="small" />
          </span>
          <span class="sr-only">Syncing</span>
        </>
      )}
    </span>
  )
}
