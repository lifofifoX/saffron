import { type MaximumAmount, unknownMaximum } from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import type { OperationMap } from '../../messaging/operations'
import { errorMessage, perform, snapshotSyncedAt } from '../stores/app'
import { picksKey } from './read-ahead'

type MaximumRequest = OperationMap['send.maximumBitcoin']['request']

// What Max would send, asked again whenever the recipient, the fee rate, the path, the picks or
// the wallet's coins change. The last answer shows until the next one. A null request is a form
// not far enough to ask.
export function useMaximumAmount(request: MaximumRequest | null): MaximumAmount {
  const [maximum, setMaximum] = useState(unknownMaximum)
  const key = request
    ? `${request.recipient}:${request.feeRate}:${request.pathIndex ?? ''}:${picksKey(request.coins)}`
    : null
  const syncedAt = snapshotSyncedAt.value

  useEffect(() => {
    if (!request) {
      setMaximum(unknownMaximum)
      return
    }

    let outdated = false

    perform('send.maximumBitcoin', request)
      .then(({ amount }) => {
        if (!outdated) setMaximum({ sats: amount === null ? null : BigInt(amount), error: null })
      })
      .catch((caught) => {
        if (!outdated) setMaximum({ sats: null, error: errorMessage(caught) })
      })

    return () => {
      outdated = true
    }
  }, [key, syncedAt])

  return maximum
}
