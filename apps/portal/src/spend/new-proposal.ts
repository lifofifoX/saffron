import { roundFeeRate } from '@saffron/chain'
import {
  addressOrNull,
  buildBitcoinSend,
  buildInscriptionSend,
  freeChangeIndex,
  inputOutpoints,
  inscriptionCoinProblem,
  isSpendable,
  networks,
  outbids,
  outpointOf,
  relayFeeRate,
  sumValues,
  type TransactionPlan,
  transactionIdOf,
  transactionOutputs,
  unsignedTransactionOf,
  type WalletUtxo,
} from '@saffron/core'
import {
  type MiniscriptNetwork,
  type SpendPath,
  scriptPathOf,
  type WalletAnalysis,
} from '@saffron/miniscript'
import type { ProposalDraftHandoff } from '@saffron/provider'
import { proposalId } from '../events/proposals'
import type { ProposalEvent } from '../events/transaction-events'
import {
  checkTransaction,
  heldChangeIndexes,
  type ProposalView,
  replaceableOf,
} from './proposal-views'
import { spendContext, type WalletRead } from './wallet-read'

// A refresh sends everything the path can spend back to the wallet's next free change address,
// which no member's wallet shows to payers, so the portal holds it like change.
export type ProposalDraft = {
  send:
    | { kind: 'bitcoin'; amount: bigint | 'max' }
    | { kind: 'inscription'; inscriptionId: string }
    | { kind: 'refresh' }
  recipient: string // ignored by a refresh
  feeRate: number
  pathIndex: number
  replacing: ProposalView | null // spends every coin of this one, so at most one confirms
}

export type DraftContext = {
  analysis: WalletAnalysis
  network: MiniscriptNetwork
  read: WalletRead
  views: readonly ProposalView[]
  // Coins locked in the wallet that drafted this payment, which would sign for none of them.
  lockedOutpoints?: ReadonlySet<string>
}

export const inscriptionGoneMessage = 'This wallet no longer holds that inscription.'
export const inscriptionTakenMessage =
  'That inscription moved or another proposal holds it. Pick again.'
export const noFreeInscriptionMessage = 'No inscription in this wallet is free to send now.'
export const inscriptionLockedMessage =
  "This inscription's coin is locked in Saffron. Unlock it there to send it."
export const inscriptionHeldMessage =
  'A pending proposal already spends this inscription. Replace that one instead.'
export const sameTransactionMessage = 'Already proposed. Change the amount, recipient or fee.'
export const cancelledCopyMessage = 'Already proposed and cancelled. Sign that one to reopen it.'
export const replacementFeeMessage =
  'A replacement must pay more than what it replaces. Pick a faster fee.'

export const keptCoinsMessage =
  'This replacement leaves out coins of what it replaces, so both could confirm. Check again, then replace.'

// Builds the transaction with the same rules Saffron uses, then runs the same check every member
// runs on a proposal, so nothing is posted that a member's own check would refuse. A
// replacement pays more than each one it replaces, as members rank proposals sharing a coin by
// fee and nodes take only a replacement that pays more. One in the mempool has used its change
// address, so its replacement takes a fresh one.
export function draftProposal(draft: ProposalDraft, context: DraftContext): ProposalEvent {
  const path = context.analysis.paths[draft.pathIndex]

  if (!path) throw new Error('Choose how to spend from this wallet')

  const network = networks[context.network]
  const kept = keptOf(context.views, draft.replacing)
  const read = withKeptCoins(context.read, kept)
  const changeIndex =
    draft.replacing?.open?.checked.changeIndex ??
    freeChangeIndex(read.used.change, -1, heldChangeIndexes(context.views))
  const changeAddress = read.addresses.payment('change', changeIndex)
  const common = {
    spendable: freeCoins(context, draft.pathIndex, draft.feeRate, draft.replacing),
    keptInputs: coinsOnPath(read, path).filter((coin) => kept.outpoints.has(outpointOf(coin))),
    recipient: draft.send.kind === 'refresh' ? changeAddress : draft.recipient,
    feeRate: draft.feeRate,
    changeAddress,
    network,
  }
  const transaction = unsignedTransactionOf(
    buildPlan(draft, path, { ...context, read }, kept, common).psbtBase64,
  )
  const inputs = new Set(inputOutpoints(transaction))

  if ([...kept.outpoints].some((outpoint) => !inputs.has(outpoint))) {
    throw new Error(keptCoinsMessage)
  }

  const id = proposalId(transactionIdOf(transaction), path)
  const copy = context.views.find((view) => view.proposal.id === id)

  if (copy?.status.kind === 'cancelled' && copy.signable) throw new Error(cancelledCopyMessage)
  if (copy) throw new Error(sameTransactionMessage)

  const { plan } = checkTransaction(transaction, path, read, context.network)
  if (!kept.plans.every((replaced) => outbids(plan, replaced))) {
    throw new Error(replacementFeeMessage)
  }

  return { kind: 'proposal', transaction, path }
}

// What Max sends in a proposal to send bitcoin, for the form to show before it is proposed: the
// one output of the proposal draftProposal makes of it, so it is refused as Propose would refuse
// it. Null while the recipient is no address.
export function maximumAmount(
  draft: Omit<ProposalDraft, 'send'>,
  context: DraftContext,
): bigint | null {
  const network = networks[context.network]

  if (!addressOrNull(draft.recipient, network)) return null

  const { transaction } = draftProposal(
    { ...draft, send: { kind: 'bitcoin', amount: 'max' } },
    context,
  )

  return sumValues(transactionOutputs(transaction, network))
}

// A replacement pays at least the lowest rate that outbids each one it replaces, even when no fee
// estimate reaches it, as when estimates haven't moved since that one went out.
export function replacementFeeRate(
  views: readonly ProposalView[],
  replacing: ProposalView,
  feeRate: number,
): number {
  const lowest = keptOf(views, replacing).plans.map((replaced) =>
    roundFeeRate(replaced.feeRate + relayFeeRate),
  )

  return Math.max(feeRate, ...lowest)
}

// Coins a new proposal may spend along the path. Coins another open proposal, or one in the
// mempool, spends stay out, so a proposal never replaces one by accident, and a replacement keeps
// its own separately. So do the coins locked in the wallet a draft came from.
export function freeCoins(
  context: Pick<DraftContext, 'analysis' | 'read' | 'views' | 'lockedOutpoints'>,
  pathIndex: number,
  feeRate: number,
  replacing: ProposalView | null,
): WalletUtxo[] {
  const path = context.analysis.paths[pathIndex]

  if (!path) return []

  const kept = keptOf(context.views, replacing)
  const taken = new Set([...heldOutpoints(context.views, kept), ...kept.outpoints])
  const coinContext = spendContext(context.read, context.lockedOutpoints)

  return coinsOnPath(context.read, path).filter(
    (coin) => !taken.has(outpointOf(coin)) && isSpendable(coin, coinContext, feeRate),
  )
}

// A coin moves whole, with every inscription on it, so a send picks a coin by its first one.
export type InscriptionCoin = {
  outpoint: string
  inscriptionId: string
  inscriptions: string[]
  inscriptionCount: number
}

// The coins a draft from Saffron leaves alone: those locked there, but for the coin Send showed
// the draft's inscription on. Its user picked that one to send, which Saffron's own Send takes as
// leave to spend the coin, and no other coin the inscription has moved to since. The leave is to
// send that inscription: a read that doesn't find it on the coin leaves the coin locked, so no
// bitcoin the form is changed to send, and no fee, spends it.
export function draftLocks(
  draft: ProposalDraftHandoff | null,
  read: Pick<WalletRead, 'coins'>,
): Set<string> {
  const locked = new Set(draft?.lockedOutpoints)

  if (draft?.kind !== 'inscription') return locked

  const { outpoint, inscriptionId } = draft
  const carried = read.coins.some(
    (coin) => outpointOf(coin) === outpoint && coin.inscriptions.includes(inscriptionId),
  )

  if (carried) locked.delete(outpoint)

  return locked
}

export const lockedPickMessage =
  'This coin was locked in Saffron when Send handed this payment over. Saffron signs the proposal only once the coin is unlocked there.'

// Whether a coin is the one the draft leaves offered though it is locked in Saffron. Send there
// would have sent it, but Saffron cosigns no proposal that spends a locked coin, so the form says
// so before the proposal is posted and the cosigners sign it.
export function isLockedDraftCoin(draft: ProposalDraftHandoff | null, outpoint: string): boolean {
  return (
    draft?.kind === 'inscription' &&
    draft.outpoint === outpoint &&
    draft.lockedOutpoints.includes(outpoint)
  )
}

// Coins carrying inscriptions that no other open proposal sends and the check would take, but for
// the path's lock, which waits until a path is picked. Those locked in the wallet a draft came from
// stay out too.
export function freeInscriptionCoins(
  context: Pick<DraftContext, 'read' | 'views' | 'lockedOutpoints'>,
  replacing: ProposalView | null,
): InscriptionCoin[] {
  const kept = keptOf(context.views, replacing)
  const taken = heldOutpoints(context.views, kept)
  const coinContext = spendContext(context.read, context.lockedOutpoints)

  return withKeptCoins(context.read, kept).coins.flatMap((coin) => {
    const [inscriptionId] = coin.inscriptions

    if (!inscriptionId || taken.has(outpointOf(coin))) return []
    if (inscriptionCoinProblem(coin, coinContext)) return []

    return [
      {
        outpoint: outpointOf(coin),
        inscriptionId,
        inscriptions: coin.inscriptions,
        inscriptionCount: coin.inscriptionCount,
      },
    ]
  })
}

// Coins that other proposals which can still confirm spend: open ones, ones in the mempool, and
// signed ones, which every member holds back a proposal from spending only some coins of. A read
// from before one went out still lists its coins.
function heldOutpoints(views: readonly ProposalView[], kept: Kept): Set<string> {
  return new Set(
    views
      .filter(isHolding)
      .flatMap((view) => view.proposal.outpoints)
      .filter((outpoint) => !kept.outpoints.has(outpoint)),
  )
}

function isHolding(view: ProposalView): boolean {
  return view.open !== null || confirmsAsItIs(view)
}

// In the mempool, or signed, so it can confirm with what it has.
function confirmsAsItIs(view: ProposalView): boolean {
  return view.status.kind === 'mempool' || view.signedAt !== null
}

// A replacement keeps every coin of the one it replaces, and of each proposal that can confirm as
// it is and spends a coin it keeps, such as a signed bump of it that added a coin, and so on.
// Spending only some of one of those would leave the rest free for another transaction that could
// confirm beside it, so it spends all of them, and at most one of them confirms. One nobody signed
// is left out, so a member without a key can't steer a replacement into other proposals' coins or
// fees; if it gets signed first, the replacement is held back and replaced again.
type Kept = { outpoints: Set<string>; plans: TransactionPlan[] }

function keptOf(views: readonly ProposalView[], replacing: ProposalView | null): Kept {
  if (!replacing) return { outpoints: new Set(), plans: [] }

  const holders = new Map<string, ProposalView[]>()

  for (const view of views.filter(confirmsAsItIs)) {
    for (const outpoint of view.proposal.outpoints) {
      const found = holders.get(outpoint)

      if (found) found.push(view)
      else holders.set(outpoint, [view])
    }
  }

  const kept = new Map([[replacing.proposal.id, replacing]])
  const outpoints = new Set(replacing.proposal.outpoints)
  const pending = [...outpoints]

  for (let outpoint = pending.pop(); outpoint !== undefined; outpoint = pending.pop()) {
    for (const view of holders.get(outpoint) ?? []) {
      if (kept.has(view.proposal.id)) continue

      kept.set(view.proposal.id, view)

      for (const next of view.proposal.outpoints.filter((coin) => !outpoints.has(coin))) {
        outpoints.add(next)
        pending.push(next)
      }
    }
  }

  const plans = [...kept.values()].flatMap((view) => {
    const plan = replaceableOf(view)?.checked.plan

    return plan ? [plan] : []
  })

  return { outpoints, plans }
}

function coinsOnPath(read: WalletRead, path: SpendPath): WalletUtxo[] {
  const scriptPath = scriptPathOf(path)

  return read.coins.map((coin): WalletUtxo => {
    if (coin.spend.kind !== 'script') throw new Error('A miniscript wallet holds only script coins')

    return { ...coin, spend: { ...coin.spend, path: scriptPath } }
  })
}

type CommonOptions = Omit<Parameters<typeof buildBitcoinSend>[0], 'amount'>

function buildPlan(
  draft: ProposalDraft,
  path: SpendPath,
  context: DraftContext,
  kept: Kept,
  common: CommonOptions,
): TransactionPlan {
  if (draft.send.kind === 'bitcoin')
    return buildBitcoinSend({ ...common, amount: draft.send.amount })
  if (draft.send.kind === 'refresh') return buildBitcoinSend({ ...common, amount: 'max' })

  const { inscriptionId } = draft.send
  const inscriptionUtxo = coinsOnPath(context.read, path).find((coin) =>
    coin.inscriptions.includes(inscriptionId),
  )

  if (!inscriptionUtxo) throw new Error(inscriptionGoneMessage)
  if (context.lockedOutpoints?.has(outpointOf(inscriptionUtxo))) {
    throw new Error(inscriptionLockedMessage)
  }
  if (heldOutpoints(context.views, kept).has(outpointOf(inscriptionUtxo))) {
    throw new Error(inscriptionHeldMessage)
  }

  return buildInscriptionSend({ ...common, inscriptionUtxo })
}

// Esplora's coins leave out the ones a proposal in the mempool spends, but its replacement keeps
// them, also through an open bump of that proposal, whose check had them.
function withKeptCoins(read: WalletRead, kept: Kept): WalletRead {
  const held = new Set(read.coins.map(outpointOf))
  const missing = kept.plans
    .flatMap((plan) => plan.inputs)
    .filter((coin) => {
      const outpoint = outpointOf(coin)

      if (held.has(outpoint)) return false

      held.add(outpoint)

      return true
    })

  return missing.length === 0 ? read : { ...read, coins: [...read.coins, ...missing] }
}
