import { signal } from '@preact/signals'
import type { MiniscriptNetwork } from '@saffron/miniscript'
import type { ProposalDraftHandoff } from '@saffron/provider'
import { onSessionEnd } from '../account/session'
import { textOf } from '../error-text'
import { requireSaffron } from '../saffron'
import type { ProposalFields } from './proposal-fields'

// One-time spend drafts handed over from Saffron's Send screen, kept in memory per wallet ID while
// the wallet's page stays open, or until the account signs out. The proposal form closes whenever
// a read of the chain fails, so what outlives it is kept here: the draft, what the member changed
// its form to, and why Saffron refused one.
const drafts = signal<ReadonlyMap<string, ProposalDraftHandoff>>(new Map())
const refusals = signal<ReadonlyMap<string, string>>(new Map())
const formFields = new Map<string, ProposalFields>()
const pendingHandoffs = new Map<string, string>()
const redeeming = new Map<string, Promise<void>>()

export function rememberProposalDraft(walletId: string, draft: ProposalDraftHandoff): void {
  formFields.delete(walletId)
  drafts.value = withEntry(drafts.value, walletId, draft)
}

export function rememberDraftHandoff(walletId: string, handoff: string): void {
  pendingHandoffs.set(walletId, handoff)
}

export function pendingDraftHandoffFor(walletId: string): string | null {
  return pendingHandoffs.get(walletId) ?? null
}

// A wallet shared from the page of one invite link may be set up at another, which the account's
// list already had it under, and the payment Send handed to the first belongs to that wallet.
export function moveDraftHandoff(from: string, to: string): void {
  const handoff = pendingHandoffs.get(from)

  if (from === to || handoff === undefined) return

  pendingHandoffs.delete(from)
  pendingHandoffs.set(to, handoff)
}

// Whether anything of a payment Saffron handed over is kept for the wallet: the handoff still to
// ask for, its draft, or why Saffron refused it.
export function holdsPaymentFor(walletId: string): boolean {
  return pendingHandoffs.has(walletId) || drafts.value.has(walletId) || refusals.value.has(walletId)
}

export function proposalDraftFor(walletId: string): ProposalDraftHandoff | null {
  return drafts.value.get(walletId) ?? null
}

// Why Saffron handed no draft over, until the member starts an empty proposal in its place.
export function draftRefusalFor(walletId: string): string | null {
  return refusals.value.get(walletId) ?? null
}

export function dismissDraftRefusal(walletId: string): void {
  refusals.value = withoutEntry(refusals.value, walletId)
}

// What the draft's form reads now. A form that opens again starts from it, not from a recipient or
// an amount the member has since changed.
export function keepDraftFields(walletId: string, fields: ProposalFields): void {
  if (drafts.value.has(walletId)) formFields.set(walletId, fields)
}

export function draftFieldsFor(walletId: string): ProposalFields | null {
  return formFields.get(walletId) ?? null
}

// Drops the handoff still being asked for too, so its answer is kept for no later form.
export function clearProposalDraft(walletId: string): void {
  pendingHandoffs.delete(walletId)
  redeeming.delete(walletId)
  formFields.delete(walletId)
  drafts.value = withoutEntry(drafts.value, walletId)
  refusals.value = withoutEntry(refusals.value, walletId)
}

// Saffron answers a handoff once, so a form that opens again while it is asked waits on the same
// answer, and the handoff stays pending until the draft is kept or Saffron refuses it. It hands the
// draft only to the wallet it was drafted for, so the page names the one it built. A refusal is
// kept like a draft: a form that opens again shows it, and fills in nothing.
export function redeemDraftHandoff(
  walletId: string,
  built: { network: MiniscriptNetwork; descriptor: string },
): Promise<void> {
  const asked = redeeming.get(walletId)
  const handoff = pendingHandoffs.get(walletId)

  if (asked) return asked
  if (!handoff || drafts.value.has(walletId)) return Promise.resolve()

  // The page may have been left or the account signed out meanwhile, and the answer goes with it.
  const stillAsked = () => redeeming.get(walletId) === redeemed
  const redeemed: Promise<void> = openDraft(handoff, built)
    .then(
      (draft) => {
        if (stillAsked()) rememberProposalDraft(walletId, draft)
      },
      (caught: unknown) => {
        if (stillAsked()) refusals.value = withEntry(refusals.value, walletId, textOf(caught))
      },
    )
    .finally(() => {
      if (!stillAsked()) return

      redeeming.delete(walletId)
      pendingHandoffs.delete(walletId)
    })

  redeeming.set(walletId, redeemed)

  return redeemed
}

async function openDraft(
  handoff: string,
  built: { network: MiniscriptNetwork; descriptor: string },
): Promise<ProposalDraftHandoff> {
  const { draft } = await requireSaffron().openMiniscriptDraft({ handoff, ...built })

  return draft
}

function withEntry<Value>(
  entries: ReadonlyMap<string, Value>,
  walletId: string,
  value: Value,
): ReadonlyMap<string, Value> {
  return new Map(entries).set(walletId, value)
}

function withoutEntry<Value>(
  entries: ReadonlyMap<string, Value>,
  walletId: string,
): ReadonlyMap<string, Value> {
  if (!entries.has(walletId)) return entries

  const next = new Map(entries)

  next.delete(walletId)

  return next
}

// A draft names a recipient and an amount, which the next account in this tab mustn't see.
function forgetDrafts(): void {
  pendingHandoffs.clear()
  redeeming.clear()
  formFields.clear()
  drafts.value = new Map()
  refusals.value = new Map()
}

onSessionEnd(forgetDrafts)
