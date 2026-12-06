import { useEffect } from 'preact/hooks'
import type { SendReadAhead } from '../../shared/wallet-types'
import { perform } from '../stores/app'

// Has the service worker read what Review of the form would read from a server, each time a form
// far enough to review changes, so Review waits for none. Nothing else of it is kept, and one that
// fails says nothing: Review reads again and shows its own error. A null request is a form not far
// enough to ask.
export function useReadAhead(request: SendReadAhead | null): void {
  const key = request && JSON.stringify(request)

  useEffect(() => {
    if (!request) return

    perform('send.readAhead', request).catch(() => undefined)
  }, [key])
}
