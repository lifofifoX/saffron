import { useState } from 'preact/hooks'
import { setUpFromSaffron } from '../setup/from-saffron'
import { errorMessage } from './error-message'
import { showWallet } from './navigation'
import type { WalletSection } from './routes'

export type SetUp = {
  working: string | null // the Saffron wallet being set up
  error: string | null
  start: (saffronWalletId: string, existingSecret?: string, section?: WalletSection) => void
}

// Sets up one of Saffron's wallets (`openFromSaffron` picks where), then shows it: on the page it
// was asked from when that is one of the wallet's own, as the proposal form Send opened it at is.
// The user approves in Saffron meanwhile, and may have gone to another page since: the wallet is
// set up all the same, and they stay where they went.
export function useSetUp(): SetUp {
  const [working, setWorking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function start(saffronWalletId: string, existingSecret?: string, section?: WalletSection) {
    const askedFrom = location.pathname

    setWorking(saffronWalletId)
    setError(null)
    setUpFromSaffron(saffronWalletId, existingSecret)
      .then((secret) => {
        if (location.pathname === askedFrom) showWallet(secret, section)
      })
      .catch((caught: unknown) => setError(errorMessage(caught)))
      .finally(() => setWorking(null))
  }

  return { working, error, start }
}
