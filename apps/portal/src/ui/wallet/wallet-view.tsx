import { Button, Notice, scriptTypeNames } from '@saffron/ui'
import { useEffect, useRef, useState } from 'preact/hooks'
import { keptWallet } from '../../account/wallet-list'
import { proofOffer } from '../../events/proof-offer'
import type { EventLog } from '../../events/use-event-log'
import type { SetupEvent } from '../../events/wallet-events'
import { walletIdOf } from '../../events/wallet-keys'
import { slotLabelsOf } from '../../setup/setup-text'
import { coinTotals } from '../../spend/spending'
import { waitingOn } from '../../spend/wallet-summary'
import { KeyNamesCard } from '../components/key-names-card'
import { QuorumTag } from '../components/keywords'
import { Link } from '../components/link'
import { MemberProof } from '../components/member-proof'
import { navigate } from '../navigation'
import { type ProposalRef, type WalletSection, walletPath } from '../routes'
import { openWallet } from '../shell/open-wallet'
import { useBuiltWallet } from '../use-built-wallet'
import { recordWalletSummary } from '../use-wallet-summaries'
import { CheckAgain } from './check-again'
import { ComposeSection } from './compose-section'
import { OverviewSection } from './overview-section'
import { PageTitle } from './page-title'
import { PolicyLines, settingsTitle } from './policy-lines'
import { ProposalSheet } from './proposal-sheet'
import { ProposalsSection } from './proposals-section'
import { ReceiveSection } from './receive-section'
import { ReplacedWallet } from './replaced-wallet'
import { SettingsSection } from './settings-section'
import { SetupFlow } from './setup-flow'
import { useKeptCheck } from './use-kept-check'
import { useListedWallet } from './use-listed-wallet'
import { useSpending } from './use-spending'
import type { WalletScope } from './wallet-scope'

type WalletViewProps = { secret: string; setup: SetupEvent; log: EventLog; section: WalletSection }

type TabKind = 'overview' | 'proposals' | 'receive' | 'settings'

const workspaceTabs: readonly { kind: TabKind; label: string }[] = [
  { kind: 'overview', label: 'Overview' },
  { kind: 'proposals', label: 'Proposals' },
  { kind: 'receive', label: 'Receive' },
  { kind: 'settings', label: settingsTitle },
]

// One event log, one build and one chain read for everything under a wallet. Until all keys are in
// (and during the check-and-save step right after they arrive), the wallet shows its setup. Once
// ready it presents tabbed workspace views (Overview, Proposals, Receive, Vault) with proposals
// opening in a right-hand inspector drawer and compose/replace flows keeping a clear back link.
export function WalletView({ secret, setup, log, section }: WalletViewProps) {
  const { state, me } = log
  const walletId = walletIdOf(secret)
  const labels = slotLabelsOf(state.names)
  const keys = state.slots.flatMap((slot) => (slot ? [slot.key] : []))
  const complete = keys.length === state.slots.length
  const memberSlots = state.members.get(me) ?? []
  const isVerifiedMember = memberSlots.length > 0
  const offer = proofOffer(state, me, log.addedHere)
  const { build, retry, compiled } = useBuiltWallet(setup, complete ? keys : null, state.names)
  const built = build.kind === 'built' ? build.wallet : null
  // The list's copy tells the account's wallet from another set up under its link, so the page
  // reads and shows nothing of a wallet until the copy says it is the one.
  const kept = useKeptCheck(
    secret,
    setup,
    state.slots.map((slot) => slot?.key ?? null),
    built?.record ?? null,
    compiled,
    retry,
  )
  const wallet = kept.kind === 'none' || kept.kind === 'kept' ? built : null
  const chain = useSpending(wallet, setup.network, log.events, state)
  const listError = useListedWallet(secret, setup.name, wallet)
  const [posted, setPosted] = useState<ProposalRef | null>(null)
  // A page that watched the wallet's keys come in stays on its setup until its member moves on,
  // and shows the step that checks the keys in the render the last key lands in: the wallet's page
  // shown for a frame first would take a click meant for the step. A wallet set up again from its
  // backup posts its keys to this page too, and skips the steps: the account's list kept its copy
  // before the last key landed, and the keys build that copy. What a key's event says of where
  // the key came from counts for nothing, as whoever fills the slot writes it.
  const [finishingSetup, setFinishingSetup] = useState(!complete)
  const keptBeforeComplete = useRef(false)
  const drafting = useRef(false)
  const behind = useRef<Behind>('overview')

  if (!complete) keptBeforeComplete.current = keptWallet(secret) !== null

  const setUpAgain = keptBeforeComplete.current && kept.kind === 'kept'
  const inSetup = !complete || (finishingSetup && !setUpAgain)
  const waiting =
    wallet && chain.spending
      ? waitingOn(chain.spending.views, wallet.analysis, state, me).length
      : 0

  useEffect(() => {
    if (!complete) {
      recordWalletSummary(secret, {
        kind: 'read',
        summary: { kind: 'keys', filled: keys.length, slots: state.slots.length },
      })
      return
    }

    if (wallet && chain.spending) {
      recordWalletSummary(secret, {
        kind: 'read',
        summary: {
          kind: 'read',
          totals: coinTotals(chain.spending),
          waitingOnYou: waiting,
          ready: chain.spending.views.filter((view) => view.status.kind === 'ready').length,
        },
      })
    }
  }, [secret, complete, keys.length, state.slots.length, wallet, chain.spending, waiting])

  useEffect(() => {
    openWallet.value = { walletId, name: setup.name }

    return () => {
      openWallet.value = null
    }
  }, [walletId, setup.name])

  const scope: WalletScope = {
    secret,
    walletId,
    setup,
    log,
    labels,
    memberSlots,
    build,
    retryBuild: retry,
    chain,
  }

  drafting.current ||= !inSetup && section.kind === 'new-proposal'

  // A proposal's sheet opens over the page it was opened from, and closing it gives that back.
  if (section.kind === 'overview' || section.kind === 'proposals') behind.current = section.kind

  const page: Page = section.kind === 'proposal' ? { kind: behind.current } : section

  function composed(proposal: ProposalRef | null) {
    setPosted(proposal)
    navigate(walletPath(walletId, proposal ? { kind: 'proposal', proposal } : { kind: 'overview' }))
  }

  function composedNew(proposal: ProposalRef | null) {
    drafting.current = false
    composed(proposal)
  }

  function finishSetup() {
    setFinishingSetup(false)
    navigate(walletPath(walletId, { kind: 'overview' }), true)
  }

  if (kept.kind === 'another') return <ReplacedWallet secret={secret} />
  if (kept.kind === 'checking') return <p class="text-sm text-content-muted">Checking…</p>

  if (kept.kind === 'failed') {
    return (
      <div class="flex flex-col items-start gap-3">
        <Notice>{kept.message}</Notice>
        <Button variant="secondary" onClick={kept.retry}>
          Try again
        </Button>
      </div>
    )
  }

  const isTabPage =
    page.kind === 'overview' ||
    page.kind === 'proposals' ||
    page.kind === 'receive' ||
    page.kind === 'settings'
  const proposalCount = chain.spending?.views.length ?? 0

  return (
    <div
      class="flex flex-col gap-6"
      data-testid={inSetup ? undefined : 'wallet-page'}
      data-page={page.kind}
    >
      {listError && <Notice>{listError}</Notice>}

      {inSetup ? (
        <div class="flex flex-col gap-3">
          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-2">
              <span class="text-[12px] font-medium tracking-wider text-content-faint uppercase">
                Setup
              </span>
              <QuorumTag>{scriptTypeNames[setup.context]}</QuorumTag>
            </div>
            {built && <CheckAgain chain={chain} />}
          </div>
          <PolicyLines scope={scope} linked={false} />
        </div>
      ) : isTabPage ? (
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <nav aria-label="Wallet sections" class="flex flex-wrap items-center gap-1">
            {workspaceTabs.map((tab) => {
              const active = page.kind === tab.kind

              return (
                <Link
                  key={tab.kind}
                  href={walletPath(walletId, { kind: tab.kind })}
                  current={active}
                  class={[
                    'inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-[13.5px] font-medium transition-colors',
                    active
                      ? 'border border-edge bg-surface text-content'
                      : 'border border-transparent text-content-muted hover:bg-surface/60 hover:text-content',
                  ].join(' ')}
                >
                  <span>{tab.label}</span>
                  {tab.kind === 'proposals' && waiting > 0 && (
                    <span
                      aria-hidden="true"
                      class="flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 font-mono text-[10px] font-semibold text-accent-content tabular-nums"
                    >
                      {waiting}
                    </span>
                  )}
                  {tab.kind === 'proposals' && waiting === 0 && proposalCount > 0 && (
                    <span
                      aria-hidden="true"
                      class="font-mono text-[11px] text-content-faint tabular-nums"
                    >
                      {proposalCount}
                    </span>
                  )}
                </Link>
              )
            })}
          </nav>
          <div class="flex shrink-0 items-center gap-2">
            <QuorumTag>{scriptTypeNames[setup.context]}</QuorumTag>
            {readsChain(page) && <CheckAgain chain={chain} />}
          </div>
        </div>
      ) : (
        <PageTitle walletId={walletId} title={composeTitles[page.kind]} back={backOf(page)}>
          <CheckAgain chain={chain} />
        </PageTitle>
      )}

      {offer && (
        <MemberProof
          setup={setup}
          slots={state.slots}
          labels={labels}
          offer={offer}
          wallet={wallet}
          statementFor={log.statementFor}
          post={log.post}
        />
      )}

      {(inSetup || page.kind === 'overview') && isVerifiedMember && (
        <KeyNamesCard
          slots={state.slots}
          names={state.names}
          labels={labels}
          memberSlots={memberSlots}
          me={me}
          post={log.post}
        />
      )}

      {inSetup ? (
        <SetupFlow scope={scope} complete={complete} onFinish={finishSetup} />
      ) : (
        <>
          {drafting.current && (
            <div hidden={page.kind !== 'new-proposal'}>
              <ComposeSection scope={scope} compose={{ kind: 'new' }} done={composedNew} />
            </div>
          )}
          {page.kind !== 'new-proposal' && (
            <PageView scope={scope} page={page} composed={composed} />
          )}
          {section.kind === 'proposal' && (
            <ProposalSheet
              scope={scope}
              proposal={section.proposal}
              pending={
                posted?.txid === section.proposal.txid &&
                posted.pathIndex === section.proposal.pathIndex
              }
              onClose={() => navigate(walletPath(walletId, { kind: behind.current }), true)}
            />
          )}
        </>
      )}
    </div>
  )
}

type Behind = 'overview' | 'proposals'
type Page = Exclude<WalletSection, { kind: 'proposal' }>
type ComposePage = Extract<Page, { kind: 'new-proposal' | 'refresh' | 'replace' }>

const composeTitles: Record<ComposePage['kind'], string> = {
  'new-proposal': 'New proposal',
  refresh: 'Refresh',
  replace: 'Replace proposal',
}

// A replacement goes back to the proposal it replaces, and every other page to the wallet's own.
function backOf(page: ComposePage): WalletSection {
  return page.kind === 'replace'
    ? { kind: 'proposal', proposal: page.proposal }
    : { kind: 'overview' }
}

// The pages that show what the last read of the chain found, and so offer another.
function readsChain(page: Page): boolean {
  return page.kind !== 'receive' && page.kind !== 'settings'
}

type PageViewProps = {
  scope: WalletScope
  page: Exclude<Page, { kind: 'new-proposal' }>
  composed: (proposal: ProposalRef | null) => void
}

function PageView({ scope, page, composed }: PageViewProps) {
  switch (page.kind) {
    case 'overview':
      return <OverviewSection scope={scope} />
    case 'proposals':
      return <ProposalsSection scope={scope} />
    case 'refresh':
      return <ComposeSection scope={scope} compose={{ kind: 'refresh' }} done={composed} />
    case 'replace':
      return (
        <ComposeSection
          scope={scope}
          compose={{ kind: 'replace', proposal: page.proposal }}
          done={composed}
        />
      )
    case 'receive':
      return <ReceiveSection scope={scope} />
    case 'settings':
      return <SettingsSection scope={scope} />
  }
}
