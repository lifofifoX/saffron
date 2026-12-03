import type { ChainTip } from '@saffron/core'
import type { MiniscriptNetwork } from '@saffron/miniscript'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { foldProposals } from '../../events/proposals'
import type { PostedEvent, WalletState } from '../../events/wallet-events'
import type { BuiltWallet } from '../../setup/wallet-setup'
import { type Spending, spendingLoader } from '../../spend/spending'
import { errorMessage } from '../error-message'

export type SpendingState = {
  spending: Spending | null // null until the first read, and after one that failed
  tip: ChainTip | null // of the last read that worked: a block that passed stays passed
  error: string | null
  checking: boolean
  checkAgain: () => void
}

// One read of the wallet for every section of its page: coins, statuses and whether each proposal
// is valid, all this member's own. A key's new name reads nothing again.
export function useSpending(
  wallet: BuiltWallet | null,
  network: MiniscriptNetwork,
  events: PostedEvent[],
  state: Pick<WalletState, 'members'>,
): SpendingState {
  const [spending, setSpending] = useState<Spending | null>(null)
  const [tip, setTip] = useState<ChainTip | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const analysis = wallet?.analysis ?? null
  const loadSpending = useMemo(
    () => (analysis ? spendingLoader(analysis, network) : null),
    [analysis, network],
  )
  const proposals = useMemo(
    () => (analysis ? foldProposals(events, analysis, state) : []),
    [events, analysis, state],
  )
  const walletState = JSON.stringify(
    proposals.map((proposal) => [proposal.id, proposal.signatures.length, proposal.cancelled]),
  )

  useEffect(() => {
    if (!loadSpending) return

    let current = true

    setChecking(true)
    setError(null)
    loadSpending(proposals, attempt)
      .then(
        (loaded) => {
          if (!current || !loaded) return

          const { tipHeight, tipMedianTime } = loaded.read

          setSpending(loaded)
          setTip({ tipHeight, tipMedianTime })
        },
        (caught: unknown) => {
          if (!current) return

          setSpending(null)
          setError(errorMessage(caught))
        },
      )
      .finally(() => {
        if (current) setChecking(false)
      })

    return () => {
      current = false
    }
  }, [loadSpending, walletState, attempt])

  return { spending, tip, error, checking, checkAgain: () => setAttempt((count) => count + 1) }
}
