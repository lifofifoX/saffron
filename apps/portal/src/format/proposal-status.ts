import {
  type BadgeTone,
  describeMissingSigners,
  shortTransactionId,
  spendConditionsOf,
} from '@saffron/ui'
import type { ProposalStatus, ProposalView } from '../spend/proposal-views'

// What a proposal pays out of the wallet: nothing for a refresh, which pays only its own change.
export function paymentsOf(view: ProposalView): ProposalView['outputs'] {
  return view.outputs.filter((output) => output.kind !== 'change')
}

export function describeStatus(status: ProposalStatus): string {
  switch (status.kind) {
    case 'confirmed':
      return `Confirmed in block ${status.blockHeight.toLocaleString('en-US')}`
    case 'mempool':
      return 'Broadcast, waiting for a block'
    case 'replaced':
      return `Replaced by ${shortTransactionId(status.by)}`
    case 'cancelled':
      return 'Cancelled'
    case 'conflicted':
      return `A coin it spends went to ${shortTransactionId(status.spender)}`
    case 'invalid':
      return `Not valid: ${status.problem}`
    case 'collecting':
      return 'Collecting signatures'
    case 'ready':
      return 'Ready to broadcast'
  }
}

// "Needs 1 more: Bob" while it collects signatures, and its status otherwise.
export function describeProposal(view: ProposalView, labelOf: (position: number) => string) {
  const missing =
    view.status.kind === 'collecting' && view.signable
      ? describeMissingSigners(spendConditionsOf(view.signable.path), signersOf(view), labelOf)
      : null

  return missing ?? describeStatus(view.status)
}

// The keys whose signatures verify, each once.
export function signersOf(view: ProposalView): number[] {
  const signatures = view.signable?.collected.signatures ?? []

  return [...new Set(signatures.map((entry) => entry.key))]
}

// A broadcast transaction has a page on an explorer.
export function isBroadcast(status: ProposalStatus): boolean {
  return status.kind === 'mempool' || status.kind === 'confirmed'
}

const statusTones: Record<ProposalStatus['kind'], BadgeTone> = {
  collecting: 'neutral',
  ready: 'success',
  mempool: 'warning',
  confirmed: 'neutral',
  cancelled: 'neutral',
  replaced: 'neutral',
  conflicted: 'danger',
  invalid: 'danger',
}

export function statusTone(status: ProposalStatus): BadgeTone {
  return statusTones[status.kind]
}

// The one tag a proposal's row carries. What waits on a key of this account says so, in the
// accent; the rest say where they stand.
export function proposalTag(
  view: ProposalView,
  waitsOnMe: boolean,
  labelOf: (position: number) => string,
): { label: string; tone: BadgeTone } {
  if (waitsOnMe) return { label: 'Needs your signature', tone: 'accent' }

  return { label: describeProposal(view, labelOf), tone: statusTone(view.status) }
}
