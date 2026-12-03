import { useEffect, useState } from 'preact/hooks'
import { ConfirmSheet } from '../../components/confirm-sheet'
import { errorMessage, perform, refreshAppState } from '../../stores/app'
import { resetToStart } from '../../stores/start-screen'

export function ResetSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [resetting, setResetting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) setError(null)
  }, [open])

  async function reset() {
    setResetting(true)
    setError(null)

    try {
      await perform('vault.reset', null)
      resetToStart()
      await refreshAppState()
      onClose()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setResetting(false)
    }
  }

  return (
    <ConfirmSheet
      open={open}
      title="Reset Saffron?"
      confirmLabel="Reset"
      busy={resetting}
      error={error}
      onConfirm={reset}
      onClose={onClose}
    >
      Reset removes every wallet from this browser and permanently deletes all saved contacts. You
      can restore your wallets with their recovery phrases, private keys, Ledger devices or backup
      files.
    </ConfirmSheet>
  )
}
