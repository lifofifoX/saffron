import type { WalletBackup } from '@saffron/miniscript'
import { useEffect, useState } from 'preact/hooks'
import { keptWallet, sameWallet } from '../../account/wallet-list'
import type { SetupEvent } from '../../events/wallet-events'
import { isKeptWallet } from '../../setup/kept-wallet'
import type { SetupCompile } from '../../setup/wallet-setup'
import { errorMessage } from '../error-message'

// none: the list keeps no copy under this link, so there is nothing to tell apart.
export type KeptCheck =
  | { kind: 'none' | 'checking' | 'kept' | 'another' }
  | { kind: 'failed'; message: string; retry: () => void }

type Answer = { complete: boolean; same: boolean } | { failed: string }

// What the list's copy says of the wallet a link's events hold. It answers before anything of the
// wallet is read or shown. While a new key is checked it keeps its last answer, but not across the
// last key: one that completes a wallet may make it another. A wallet this page built before the
// list kept its copy, as one just completed here is, needs no second look. The engine failing is
// shown as that, to try again, never as another wallet. compiled: the compile the page builds the
// wallet from, shared with this check and made again by compileAgain.
export function useKeptCheck(
  secret: string,
  setup: SetupEvent,
  slotKeys: readonly (string | null)[],
  built: WalletBackup | null,
  compiled: SetupCompile | null,
  compileAgain: () => void,
): KeptCheck {
  const kept = keptWallet(secret)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [attempt, setAttempt] = useState(0)
  const complete = slotKeys.every((key) => key !== null)
  const subject = [
    kept?.network,
    kept?.descriptor,
    setup.network,
    setup.context,
    setup.text,
    ...slotKeys,
  ].join('\n')

  useEffect(() => {
    if (!kept) return

    let current = true

    isKeptWallet(kept, setup, slotKeys, compiled).then(
      (same) => {
        if (current) setAnswer({ complete, same })
      },
      (caught: unknown) => {
        if (current) setAnswer({ failed: errorMessage(caught) })
      },
    )

    return () => {
      current = false
    }
  }, [subject, compiled, attempt])

  if (!kept) return { kind: 'none' }

  if (answer && 'failed' in answer) {
    // Trying again reads as checking until the new answer lands.
    const retry = () => {
      setAnswer(null)
      setAttempt((count) => count + 1)
      compileAgain()
    }

    return { kind: 'failed', message: answer.failed, retry }
  }

  if (answer === null || answer.complete !== complete) {
    return { kind: built && sameWallet(kept, built) ? 'kept' : 'checking' }
  }

  return { kind: answer.same ? 'kept' : 'another' }
}
