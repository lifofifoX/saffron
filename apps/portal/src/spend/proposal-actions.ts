import type { EsploraClient } from '@saffron/chain'
import { attachPreviousTransactions, broadcastTransaction } from '@saffron/core'
import type { PsbtRequest } from '@saffron/miniscript'
import { finalizePsbt, updatePsbt } from '../engine/engine-client'
import { type OpenProposal, type ProposalView, replaceableOf } from './proposal-views'
import { isRefreshPlan } from './refresh'

// The form keeps one recipient, so a proposal built elsewhere that pays several isn't offered. A
// refresh pays none and is replaced by another refresh.
export function isReplaceable(view: ProposalView): boolean {
  const replaced = replaceableOf(view)

  if (!replaced) return false

  const { plan } = replaced.checked

  return (
    isRefreshPlan(plan) || plan.outputs.filter((output) => output.kind !== 'change').length === 1
  )
}

// The rebuild with each wsh coin's funding transaction, which other signers check its amount
// against. Only a PSBT leaving for one carries them, since each input holds a copy.
export async function requestWithFunding(open: OpenProposal): Promise<PsbtRequest> {
  const plan = attachPreviousTransactions(open.checked.plan, open.funding)

  return { ...open.request, psbt: await updatePsbt({ ...open.request, psbt: plan.psbtBase64 }) }
}

// Where to look before proposing it again, after a broadcast that may have gone out: its status.
export const checkProposalFirst = 'Check again before making a new proposal for it.'

// The engine finalizes along the path with the secrets the broadcaster typed, which never reach
// the relay. Another member having sent it already counts as success.
export async function broadcastProposal(
  view: ProposalView,
  esplora: EsploraClient,
  preimages: string[],
): Promise<void> {
  const open = requireOpen(view)
  const finalized = await finalizePsbt({ ...open.request, psbt: open.collected.psbt, preimages })

  if (finalized.txid !== view.proposal.txid) {
    throw new Error('The finalized transaction is not the one proposed')
  }

  if (finalized.virtualSize > open.checked.plan.virtualSize) {
    throw new Error('The signed transaction is larger than its fee estimate')
  }

  await broadcastTransaction(esplora, finalized, checkProposalFirst)
}

// A cancelled proposal that still passes the check can be signed, which reopens it.
export function requireSignable(view: ProposalView): OpenProposal {
  if (!view.signable) throw new Error('This proposal no longer takes signatures')

  return view.signable
}

function requireOpen(view: ProposalView): OpenProposal {
  if (!view.open) throw new Error('This proposal no longer takes signatures')

  return view.open
}
