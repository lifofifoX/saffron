import { Button, Notice } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { ledgerShowedMessage } from '../../format/ledger'
import { showOnLedger } from '../../ledger/ledger-device'
import { errorMessage } from '../../stores/app'

type LedgerCheckProps = {
  lane: 'payment' | 'ordinals'
  index: number // on the lane's receive chain
  address: string
}

// Shows a receive address on the device, which derives it itself.
export function LedgerCheck({ lane, index, address }: LedgerCheckProps) {
  const [showing, setShowing] = useState(false)
  const [shown, setShown] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function show() {
    setShowing(true)
    setError(null)

    try {
      await showOnLedger(lane, 'receive', index, address)
      setShown(true)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setShowing(false)
    }
  }

  return (
    <div class="flex w-full flex-col gap-2">
      <Button variant="secondary" fullWidth loading={showing} onClick={show}>
        Show on Ledger
      </Button>
      {showing && (
        <p class="text-center text-xs text-content-muted">Check the address on your Ledger.</p>
      )}
      {shown && <p class="text-center text-xs text-content-muted">{ledgerShowedMessage}</p>}
      {error && <Notice>{error}</Notice>}
    </div>
  )
}
