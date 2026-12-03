import { Badge } from '@saffron/ui'
import type { SummaryState } from '../use-wallet-summaries'

type WalletStatusProps = {
  state: SummaryState | undefined
  kept: boolean // the account's list keeps a copy, so every key was in once
}

// What a wallet waits on, as tags: keys, a signature, a broadcast. A kept wallet with no events had
// every key in, so the relay no longer has it.
export function WalletStatus({ state, kept }: WalletStatusProps) {
  if (state?.kind !== 'read') return null

  const { summary } = state

  if (summary.kind === 'empty') {
    return kept ? <Badge tone="warning">Gone from the portal</Badge> : null
  }

  if (summary.kind === 'replaced') return <Badge tone="danger">Another wallet at its link</Badge>

  if (summary.kind === 'keys') {
    return (
      <Badge tone="warning">
        {summary.filled} of {summary.slots} keys
      </Badge>
    )
  }

  return (
    <>
      {summary.waitingOnYou > 0 && (
        <Badge tone="accent">
          {summary.waitingOnYou === 1
            ? 'Needs your signature'
            : `${summary.waitingOnYou} need your signature`}
        </Badge>
      )}
      {summary.ready > 0 && (
        <Badge tone="success">
          {summary.ready === 1 ? 'Ready to broadcast' : `${summary.ready} ready to broadcast`}
        </Badge>
      )}
    </>
  )
}
