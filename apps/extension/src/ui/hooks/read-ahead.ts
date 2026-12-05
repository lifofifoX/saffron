import { useEffect } from 'preact/hooks'
import type { CoinPicks, SendReadAhead } from '../../shared/wallet-types'
import { perform } from '../stores/app'

export function picksKey(coins: CoinPicks | null): string {
  if (!coins) return ''

  return `${coins.outpoints.join(',')}|${coins.confirmed.join(',')}|${coins.confirmedPending.join(',')}`
}

function readAheadKey(request: SendReadAhead | null): string | null {
  if (!request) return null
  if (request.kind === 'inscription') {
    return `i:${request.inscriptionId}:${request.recipient}:${request.feeRate}:${request.pathIndex ?? ''}`
  }

  return `b:${request.recipient}:${request.amount}:${request.feeRate}:${request.pathIndex ?? ''}:${picksKey(request.coins)}`
}

// Has the service worker read what Review of the form would read from a server, each time a form
// far enough to review changes, so Review waits for none. Nothing else of it is kept, and one that
// fails says nothing: Review reads again and shows its own error. A null request is a form not far
// enough to ask.
export function useReadAhead(request: SendReadAhead | null): void {
  const key = readAheadKey(request)

  useEffect(() => {
    if (!request) return

    perform('send.readAhead', request).catch(() => undefined)
  }, [key])
}
