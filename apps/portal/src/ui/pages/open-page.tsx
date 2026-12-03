import { Notice } from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import { openForPayment } from '../../setup/from-saffron'
import { errorMessage } from '../error-message'
import { showWallet } from '../navigation'

// Saffron opens a wallet that isn't at a portal yet here, at ?open=<handoff>.
export function OpenPage({ handoff }: { handoff: string }) {
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let left = false

    openForPayment(handoff, () => left)
      .then((opened) => {
        if (!opened) return

        showWallet(opened.secret, opened.hasDraft ? { kind: 'new-proposal' } : { kind: 'overview' })
      })
      .catch((caught: unknown) => {
        if (!left) setError(errorMessage(caught))
      })

    return () => {
      left = true
    }
  }, [handoff])

  if (error) return <Notice>{error}</Notice>

  return <p class="text-sm text-content-muted">Opening the wallet from Saffron…</p>
}
