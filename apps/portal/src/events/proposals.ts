import { inputOutpoints, transactionIdOf } from '@saffron/core'
import {
  canonicalPath,
  type RawSignature,
  type SpendPath,
  type WalletAnalysis,
} from '@saffron/miniscript'
import type { ProposalEvent } from './transaction-events'
import type { PostedEvent, WalletState } from './wallet-events'

export type PostedSignatures = {
  at: number // the event's place among the wallet's events
  signatures: RawSignature[]
}

export type Proposal = {
  id: string // the transaction and the path it spends along
  txid: string
  transaction: string
  path: SpendPath
  pathIndex: number // the wallet's path it spends along
  outpoints: string[] // each coin it spends once
  author: string // the member who proposed it
  signatures: PostedSignatures[] // every member's signatures event for the txid, in the relay's order
  cancelled: boolean // its author asked to withdraw it
}

type ParsedProposal = { id: string; txid: string; path: string; outpoints: string[] }

// Each proposal's transaction and path are read once, however often the events fold again.
const parsed = new WeakMap<ProposalEvent, ParsedProposal>()

// Every member folds the same events the same way, in the relay's order. A proposal is its
// transaction along its path, so nobody can take an honest proposal's place by posting the same
// transaction along another path. One along a path that isn't the wallet's is left out, so posting
// a transaction along many made-up paths can't make each signatures event count many times.
// Signatures and cancels name the transaction, so they count for each path it is already proposed
// along when they come. Only members propose and sign, and only a proposal's author cancels it.
// Whether a proposal is valid, replaced, or withdrawn (a cancel counts only while no signature
// verifies) needs chain reads and the engine, so that stays each member's own view.
export function foldProposals(
  posted: readonly PostedEvent[],
  analysis: Pick<WalletAnalysis, 'paths'>,
  { members }: Pick<WalletState, 'members'>,
): Proposal[] {
  const pathIndexes = new Map(analysis.paths.map((path, index) => [canonicalPath(path), index]))
  const proposals = new Map<string, Proposal>()
  const byTxid = new Map<string, Proposal[]>()

  for (const [at, { author, event }] of posted.entries()) {
    if (event.kind === 'cancel') {
      for (const proposal of byTxid.get(event.txid) ?? []) {
        if (proposal.author === author) proposal.cancelled = true
      }

      continue
    }

    if (!members.has(author)) continue

    if (event.kind === 'proposal') {
      const { id, txid, path, outpoints } = parsedProposal(event)
      const pathIndex = pathIndexes.get(path)

      if (pathIndex === undefined || proposals.has(id)) continue

      const proposal: Proposal = {
        id,
        txid,
        transaction: event.transaction,
        path: event.path,
        pathIndex,
        outpoints,
        author,
        signatures: [],
        cancelled: false,
      }
      const copies = byTxid.get(txid)

      proposals.set(id, proposal)

      if (copies) copies.push(proposal)
      else byTxid.set(txid, [proposal])

      continue
    }

    if (event.kind !== 'signatures') continue

    for (const proposal of byTxid.get(event.txid) ?? []) {
      proposal.signatures.push({ at, signatures: event.signatures })
    }
  }

  return [...proposals.values()]
}

export function proposalId(txid: string, path: SpendPath): string {
  return idOf(txid, canonicalPath(path))
}

function idOf(txid: string, canonical: string): string {
  return `${txid} ${canonical}`
}

function parsedProposal(event: ProposalEvent): ParsedProposal {
  const known = parsed.get(event)

  if (known) return known

  const txid = transactionIdOf(event.transaction)
  const path = canonicalPath(event.path)
  const read = {
    id: idOf(txid, path),
    txid,
    path,
    outpoints: [...new Set(inputOutpoints(event.transaction))],
  }

  parsed.set(event, read)

  return read
}
