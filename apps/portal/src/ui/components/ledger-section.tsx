import { Button } from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { SetupEvent } from '../../events/wallet-events'
import type { BuiltWallet } from '../../setup/wallet-setup'
import { errorMessage } from '../error-message'

type LedgerButtonProps = {
  setup: SetupEvent
  wallet: BuiltWallet
  onOutcome: (outcome: { ok: boolean; message: string }) => void
}

// A Ledger signs only for a wallet it registered, after showing its name, template and keys.
export function LedgerButton({ setup, wallet, onOutcome }: LedgerButtonProps) {
  const [working, setWorking] = useState(false)

  async function register() {
    setWorking(true)

    try {
      const [{ withLedger }, { registeredWallet, showAddressZero }] = await Promise.all([
        import('@saffron/ledger'),
        import('../../ledger/ledger-wallet'),
      ])
      await withLedger(setup.network, 'allowed-or-pick', async (session) =>
        showAddressZero(
          session,
          await registeredWallet(session, setup.name, wallet.analysis),
          wallet.addresses.ordinals,
        ),
      )
      onOutcome({ ok: true, message: "Registered. The Ledger's address 0 matches." })
    } catch (caught) {
      onOutcome({ ok: false, message: errorMessage(caught) })
    } finally {
      setWorking(false)
    }
  }

  return (
    <Button size="small" variant="secondary" loading={working} onClick={register}>
      Register on Ledger
    </Button>
  )
}
