import { createEsploraClient, createOrdClient } from '@saffron/chain'
import type { WalletAnalysis, WalletBackup } from '@saffron/miniscript'
import { esploraUrl, ordUrl } from '../config'
import { foldProposals } from '../events/proposals'
import {
  foldEvents,
  type PostedEvent,
  type StatementWallet,
  type WalletState,
} from '../events/wallet-events'
import { chainProblem } from '../setup/chain-checks'
import { isKeptWallet, isTakenWithoutSetup } from '../setup/kept-wallet'
import { compileOnce } from '../setup/wallet-setup'
import { type OpenProposal, type ProposalView, viewProposals } from './proposal-views'
import { type CoinTotals, coinTotals } from './spending'
import { readWallet } from './wallet-read'

// What the start page says of a wallet, from this member's own reads, as its page would.
export type WalletSummary =
  | { kind: 'empty' } // nothing set up, or for another network than the portal's
  | { kind: 'keys'; filled: number; slots: number }
  | { kind: 'replaced' } // the link opens another wallet than the copy the list keeps under it
  | { kind: 'read'; totals: CoinTotals; waitingOnYou: number; ready: number }

// kept: the copy the account's list keeps of the wallet. Nothing of another wallet under its link
// is read, as its page reads none. skipped: events under the link the portal couldn't read.
export async function summarizeWallet(
  events: readonly PostedEvent[],
  wallet: StatementWallet,
  me: string,
  kept: WalletBackup | null,
  skipped = 0,
): Promise<WalletSummary> {
  const state = foldEvents(events, wallet)
  const { setup, slots } = state

  if (!setup) {
    const taken = kept !== null && isTakenWithoutSetup(events.length, skipped)

    return { kind: taken ? 'replaced' : 'empty' }
  }

  const slotKeys = slots.map((slot) => slot?.key ?? null)
  const compiled = compileOnce(setup, slotKeys)

  if (kept && !(await isKeptWallet(kept, setup, slotKeys, compiled))) return { kind: 'replaced' }

  if (!compiled) {
    return { kind: 'keys', filled: slots.filter(Boolean).length, slots: slots.length }
  }

  const analysis = await compiled()
  const readers = {
    esplora: createEsploraClient(esploraUrl(setup.network)),
    ord: createOrdClient(ordUrl(setup.network)),
  }
  const read = await readWallet(analysis, setup.network, readers)
  const problem = chainProblem(setup, read)

  if (problem) throw new Error(problem)

  const views = await viewProposals(foldProposals(events, analysis, state), {
    analysis,
    network: setup.network,
    read,
    esplora: readers.esplora,
    ord: readers.ord,
  })

  return {
    kind: 'read',
    totals: coinTotals({ read }),
    waitingOnYou: waitingOn(views, analysis, state, me).length,
    ready: views.filter((view) => view.status.kind === 'ready').length,
  }
}

// The proposals that still need a signature from a key the account proved it holds.
export function waitingOn(
  views: readonly ProposalView[],
  analysis: WalletAnalysis,
  state: Pick<WalletState, 'members' | 'slots'>,
  me: string,
): ProposalView[] {
  const ownKeys = (state.members.get(me) ?? []).flatMap((slot) => state.slots[slot]?.key ?? [])
  const positions = keyPositions(analysis, ownKeys)

  return views.filter((view) => waitsOn(view, positions))
}

// A proposal still collecting whose path still needs a signature one of these keys can give.
export function waitsOn(view: ProposalView, positions: readonly number[]): boolean {
  if (view.status.kind !== 'collecting' || !view.open) return false

  const signed = signedKeys(view.open)

  return view.open.path.signers.some((group) => {
    const done = group.keys.filter((key) => signed.has(key)).length

    return (
      done < group.threshold &&
      group.keys.some((key) => positions.includes(key) && !signed.has(key))
    )
  })
}

function signedKeys(open: OpenProposal): ReadonlySet<number> {
  return new Set(open.collected.signatures.map((signature) => signature.key))
}

function keyPositions(analysis: WalletAnalysis, keys: readonly string[]): number[] {
  return analysis.keys.flatMap((key, position) => (keys.includes(key.expression) ? [position] : []))
}
