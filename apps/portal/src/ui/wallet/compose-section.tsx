import { Button, Notice } from '@saffron/ui'
import { useEffect } from 'preact/hooks'
import { notMemberMessage } from '../../events/use-event-log'
import { isMember } from '../../events/wallet-events'
import type { BuiltWallet } from '../../setup/wallet-setup'
import {
  clearProposalDraft,
  draftFieldsFor,
  draftRefusalFor,
  keepDraftFields,
  pendingDraftHandoffFor,
  proposalDraftFor,
  redeemDraftHandoff,
} from '../../spend/handoff-draft'
import { replaceableOf } from '../../spend/proposal-views'
import { refreshNotice } from '../../spend/refresh'
import type { Spending } from '../../spend/spending'
import { ProposalForm } from '../components/proposal-form'
import { startEmptyProposal } from '../navigation'
import type { ProposalRef } from '../routes'
import { ChainPanel, Loading } from './wallet-panels'
import type { WalletScope } from './wallet-scope'

export type Compose =
  | { kind: 'new' }
  | { kind: 'refresh' }
  | { kind: 'replace'; proposal: ProposalRef }

type ComposeSectionProps = {
  scope: WalletScope
  compose: Compose
  done: (posted: ProposalRef | null) => void
}

// A new proposal, a refresh or a replacement, each on its own page. A payment from Saffron's Send
// is asked for as soon as the wallet is built: its handoff lasts minutes, and the read of the chain
// the form waits on may take longer, or fail.
export function ComposeSection({ scope, compose, done }: ComposeSectionProps) {
  const { walletId, setup, build } = scope
  const descriptor = build.kind === 'built' ? build.wallet.analysis.descriptor : null
  const handoff = compose.kind === 'new' ? pendingDraftHandoffFor(walletId) : null

  useEffect(() => {
    if (handoff === null || descriptor === null) return

    redeemDraftHandoff(walletId, { network: setup.network, descriptor })
  }, [handoff, descriptor, walletId])

  return (
    <ChainPanel scope={scope}>
      {(wallet, spending) => (
        <ComposeForm
          scope={scope}
          wallet={wallet}
          spending={spending}
          compose={compose}
          done={done}
        />
      )}
    </ChainPanel>
  )
}

type ComposeFormProps = ComposeSectionProps & { wallet: BuiltWallet; spending: Spending }

// A proposal that left the wallet's open ones and the mempool can't be replaced, and a refresh stops
// once no coin is due, so a later read doesn't turn it into a payment. This form closes whenever a
// read of the chain fails, so a payment from Saffron's Send, and why Saffron handed none over, are
// read from where they outlive it.
function ComposeForm({ scope, wallet, spending, compose, done }: ComposeFormProps) {
  const { walletId, setup, log } = scope
  const startsNew = compose.kind === 'new'
  const draft = startsNew ? proposalDraftFor(walletId) : null
  const draftRefusal = startsNew ? draftRefusalFor(walletId) : null
  const loadingDraft =
    startsNew && !draft && !draftRefusal && pendingDraftHandoffFor(walletId) !== null

  const finish = (proposal: ProposalRef | null) => {
    if (compose.kind === 'new') clearProposalDraft(walletId)

    done(proposal)
  }

  const form = {
    setup,
    wallet,
    spending,
    post: log.post,
    done: finish,
  }

  if (!isMember(log.state, log.me)) return <Notice tone="info">{notMemberMessage}</Notice>
  if (loadingDraft) return <Loading />

  // A payment that didn't arrive leaves no form in its place to fill in again: one started here
  // knows none of the coins locked in Saffron, so starting it is the member's own choice.
  if (draftRefusal) {
    return (
      <div class="flex flex-col items-start gap-3" data-testid="draft-failed">
        <Notice>{draftRefusal}</Notice>
        <p class="text-sm text-content-muted">
          Nothing of the payment was filled in. A proposal started here doesn't know which coins are
          locked in Saffron.
        </p>
        <Button variant="secondary" onClick={() => startEmptyProposal(walletId)}>
          Start an empty proposal
        </Button>
      </div>
    )
  }

  if (compose.kind === 'replace') {
    const replacing = spending.views.find(
      (view) =>
        view.proposal.txid === compose.proposal.txid &&
        view.proposal.pathIndex === compose.proposal.pathIndex &&
        replaceableOf(view) !== null,
    )

    if (!replacing) return <Notice tone="info">This proposal can't be replaced now.</Notice>

    return (
      <ProposalForm
        key={replacing.proposal.id}
        {...form}
        replacing={replacing}
        refreshPath={null}
      />
    )
  }

  if (compose.kind === 'refresh') {
    const refresh = refreshNotice(wallet.analysis, spending.read)

    if (!refresh || refresh.keptCount === refresh.coinCount) {
      return <Notice tone="info">No coin needs a refresh now.</Notice>
    }

    return <ProposalForm key="refresh" {...form} replacing={null} refreshPath={refresh.pathIndex} />
  }

  return (
    <ProposalForm
      key={draft ? `handoff-${draft.kind}-${draft.pathIndex}` : 'new'}
      {...form}
      replacing={null}
      refreshPath={null}
      handoffDraft={draft}
      keptFields={draftFieldsFor(walletId)}
      onFieldsChange={(fields) => keepDraftFields(walletId, fields)}
    />
  )
}
