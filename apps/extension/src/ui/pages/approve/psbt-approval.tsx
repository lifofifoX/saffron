import type { WalletLayout } from '@saffron/core'
import {
  formatBitcoin,
  formatFeeRate,
  groupClass,
  InscriptionNames,
  inscriptionNoun,
  Notice,
} from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import type {
  ApprovalPsbt,
  ApprovalView,
  SpentInscriptionNames,
} from '../../../shared/approval-types'
import { ledgerListingNotice, ledgerPsbtPassMessage } from '../../format/ledger'
import { firstOutputCount, useFirstRows } from '../../hooks/first-rows'
import { signPsbtsOnLedger } from '../../ledger/ledger-device'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout, Section } from './approval-layout'
import { signOnLedgerLabel, useLedgerStep } from './ledger-step'
import { OutputAddress } from './output-address'

type PsbtView = Extract<ApprovalView, { kind: 'sign-psbt' }>

type PaidOutput = Pick<ApprovalPsbt['outputs'][number], 'address' | 'value' | 'own'> &
  Partial<Pick<ApprovalPsbt['outputs'][number], 'script'>>

const ownLabels = {
  ordinals: 'Your protected address',
  receive: 'Your payment address',
  change: 'Your change',
}

// A single-address wallet spends bitcoin at its one address, so it isn't a protected one.
function ownLabelOf(own: PaidOutput['own'], layout: WalletLayout): string {
  if (!own) return 'Someone else'
  if (layout === 'single-address') return 'Your address'

  return ownLabels[own]
}

export function PsbtApproval({ view, actions }: { view: PsbtView; actions: ApprovalActions }) {
  const ledgerStep = useLedgerStep()
  const several = view.psbts.length > 1
  const { ledger } = view
  const listsOnLedger = ledger !== null && view.psbts.some(isListing)

  async function approve(walletId: string) {
    const signatures = ledger
      ? await ledgerStep.signing((show) =>
          signPsbtsOnLedger(ledger, (psbtPosition, lane, position, count) =>
            show(ledgerPsbtPassMessage(psbtPosition, ledger.psbts.length, lane, position, count)),
          ),
        )
      : null

    await actions.approve(walletId, { ledger: signatures })
  }

  return (
    <ApprovalLayout
      origin={view.origin}
      title={several ? `Sign ${view.psbts.length} PSBTs` : 'Sign PSBT'}
      approveLabel={approveLabelOf(view)}
      walletId={view.walletId}
      walletName={view.walletName}
      status={ledgerStep.step}
      actions={{ ...actions, approve }}
    >
      {several && <Summary psbts={view.psbts} layout={view.layout} />}
      {listsOnLedger && <Notice tone="warning">{ledgerListingNotice}</Notice>}
      {view.psbts.map((psbt, position) => (
        // Two PSBTs can share a txid, and a window's PSBTs never move.
        <div key={position} class="flex flex-col gap-4" data-testid="approval-psbt">
          {several && <h2 class="text-sm font-semibold">PSBT {position + 1}</h2>}
          {isListing(psbt) ? (
            <ListingDetails psbt={psbt} layout={view.layout} />
          ) : (
            <WholeDetails psbt={psbt} layout={view.layout} />
          )}
        </div>
      ))}
    </ApprovalLayout>
  )
}

function isListing(psbt: ApprovalPsbt): boolean {
  return psbt.commitment === 'listing'
}

// A site sizes each PSBT's lists, and a request holds up to 20 PSBTs, so the window opens with what
// they take from the wallet in all, then every warning about its own coins, then each coin they
// list, where no PSBT's lists can push them away. A PSBT that would pay the wallet does so only if
// the site completes it, so what one would bring never offsets what another takes. A site sizes
// the listings too, so they come after the warnings, and each says which coin and who is paid.
function Summary({ psbts, layout }: { psbts: ApprovalPsbt[]; layout: WalletLayout }) {
  const taken = psbts
    .flatMap(({ leaving }) => (leaving === null ? [] : [BigInt(leaving)]))
    .filter((leaving) => leaving > 0n)
  const listed = psbts.flatMap((psbt, position) =>
    psbt.listings.map((listing) => ({ position, listing })),
  )
  const warnings = psbts.flatMap((psbt, position) =>
    ownWarningsOf(psbt).map((warning) => `PSBT ${position + 1}: ${warning}`),
  )
  const { shown, showAll } = useFirstRows(listed)

  if (taken.length === 0 && listed.length === 0 && warnings.length === 0) return null

  return (
    <div class="flex flex-col gap-4" data-testid="approval-summary">
      {taken.length > 0 && (
        <Section label="In all">
          <dl class="text-sm">
            <LeavingRow
              leaving={taken.reduce((total, leaving) => total + leaving, 0n)}
              testId="approval-summary-leaving"
            />
          </dl>
        </Section>
      )}
      <Warnings warnings={warnings} />
      <OwnInscriptionLists psbts={psbts} numbered />
      {listed.length > 0 && (
        <Section label="Lists in all">
          <ul
            class={`flex flex-col divide-y divide-line ${groupClass}`}
            data-testid="approval-summary-listings"
          >
            {shown.map(({ position, listing }) => (
              <li
                key={`${position} ${listing.outpoint}`}
                class="flex flex-col gap-1.5 px-3 py-2.5 text-xs"
              >
                <span class="flex justify-between gap-3">
                  <span class="min-w-0 font-medium">
                    PSBT {position + 1} lists {listedCoin(listing)}
                  </span>
                  <span class="shrink-0 tabular-nums">
                    for {formatBitcoin(BigInt(listing.payment.value))} BTC
                  </span>
                </span>
                {listing.inscriptionCount > 0 && (
                  <InscriptionNames
                    inscriptions={listing.inscriptions.slice(0, 1)}
                    count={listing.inscriptionCount}
                  />
                )}
                <span class="text-content-muted">
                  Paid to: {ownLabelOf(listing.payment.own, layout)}
                </span>
              </li>
            ))}
          </ul>
          {showAll}
        </Section>
      )}
    </div>
  )
}

// A coin with inscriptions is named by its first, below; a plain one by what it holds.
function listedCoin({ value, inscriptionCount }: ApprovalPsbt['listings'][number]): string {
  if (inscriptionCount === 0) return `a coin of ${formatBitcoin(BigInt(value))} BTC`

  return `a coin with ${inscriptionCount.toLocaleString('en-US')} ${inscriptionNoun(inscriptionCount)}`
}

function approveLabelOf({ ledger, broadcasts }: PsbtView): string {
  if (ledger) return broadcasts ? 'Sign on Ledger and broadcast' : signOnLedgerLabel

  return broadcasts ? 'Sign and broadcast' : 'Sign'
}

type DetailsProps = { psbt: ApprovalPsbt; layout: WalletLayout }

function listedTitle(inscriptionCount: number): string {
  if (inscriptionCount === 0) return 'A coin'
  if (inscriptionCount === 1) return 'A coin with this inscription'

  return `A coin with these ${inscriptionCount.toLocaleString('en-US')} ${inscriptionNoun(inscriptionCount)}`
}

// A site sizes what a PSBT lists and sends, so its warnings, and a whole transaction's cost, come
// before those lists: first those about the wallet's own coins, then the few about others'.
function ListingDetails({ psbt, layout }: DetailsProps) {
  return (
    <>
      <Warnings warnings={ownWarningsOf(psbt)} />
      <Warnings warnings={psbt.otherNotices} />
      {psbt.listings.map((listing) => (
        <div key={listing.outpoint} class="flex flex-col gap-4">
          <Section label="Lists">
            <div
              class={`flex flex-col gap-2 px-3 py-2.5 text-xs ${groupClass}`}
              data-testid="approval-listing"
            >
              <p class="flex justify-between gap-3">
                <span class="min-w-0 font-medium">{listedTitle(listing.inscriptionCount)}</span>
                <span class="shrink-0 tabular-nums">
                  {formatBitcoin(BigInt(listing.value))} BTC
                </span>
              </p>
              {listing.inscriptionCount > 0 && (
                <InscriptionNames
                  inscriptions={listing.inscriptions}
                  count={listing.inscriptionCount}
                />
              )}
            </div>
          </Section>
          <Section label="For">
            <ul class={groupClass} data-testid="approval-listing-payment">
              <OutputRow output={listing.payment} layout={layout} />
            </ul>
            <p class="text-xs text-content-muted">
              Anyone can take it by paying this, until it moves.
            </p>
          </Section>
        </div>
      ))}
    </>
  )
}

function WholeDetails({ psbt, layout }: DetailsProps) {
  const signing = psbt.inputs.filter(({ signs }) => signs)
  const { shown, showAll } = useFirstRows(psbt.outputs, psbt.txid, firstOutputCount)

  return (
    <>
      <Section label="You sign">
        <p class="text-sm" data-testid="approval-signing">
          {signing.length} of {psbt.inputs.length} inputs,{' '}
          {formatBitcoin(signing.reduce((total, input) => total + BigInt(input.value ?? 0), 0n))}{' '}
          BTC
        </p>
      </Section>
      <Section label="Cost">
        <dl class="flex flex-col gap-1.5 text-sm">
          <div class="flex justify-between gap-3">
            <dt class="text-content-muted">Fee</dt>
            <dd class="tabular-nums">
              {formatBitcoin(BigInt(psbt.fee ?? 0))} BTC
              {psbt.feeRate !== null && `, about ${formatFeeRate(psbt.feeRate)}`}
            </dd>
          </div>
          {psbt.leaving !== null && (
            <LeavingRow leaving={BigInt(psbt.leaving)} testId="approval-leaving" />
          )}
        </dl>
      </Section>
      <Warnings warnings={ownWarningsOf(psbt)} />
      <OwnInscriptionLists psbts={[psbt]} />
      <Warnings warnings={psbt.otherNotices} />
      <Section label="Sends">
        <ul
          class={`flex flex-col divide-y divide-line ${groupClass}`}
          data-testid="approval-outputs"
        >
          {shown.map((output) => (
            <OutputRow key={output.index} output={output} layout={layout}>
              {output.inscriptions.length > 0 && (
                <div class="flex flex-col gap-1 text-xs" data-testid="approval-output-inscriptions">
                  <span class="text-content-muted">With</span>
                  <InscriptionNames
                    inscriptions={output.inscriptions}
                    count={output.inscriptionCount}
                  />
                </div>
              )}
            </OutputRow>
          ))}
        </ul>
        {showAll}
      </Section>
    </>
  )
}

function LeavingRow({ leaving, testId }: { leaving: bigint; testId: string }) {
  return (
    <div class="flex justify-between gap-3">
      <dt class="text-content-muted">{leaving < 0n ? 'This wallet gets' : 'Leaves this wallet'}</dt>
      <dd class="font-semibold tabular-nums" data-testid={testId}>
        {formatBitcoin(leaving < 0n ? -leaving : leaving)} BTC
      </dd>
    </div>
  )
}

// What a PSBT warns about the wallet's own coins, its earlier listings among them.
function ownWarningsOf(psbt: ApprovalPsbt): string[] {
  return [
    ...psbt.ownNotices,
    ...psbt.earlierListings.map(
      ({ price, signedAt }) =>
        `You listed this coin for ${formatBitcoin(BigInt(price))} BTC on ${new Date(signedAt).toLocaleDateString()}. That listing holds until it moves.`,
    ),
  ]
}

function Warnings({ warnings }: { warnings: string[] }) {
  return (
    <>
      {warnings.map((warning, position) => (
        // Two listings of one coin can read the same.
        <Notice key={position} tone="warning">
          {warning}
        </Notice>
      ))}
    </>
  )
}

type OwnInscriptionListsProps = {
  psbts: ApprovalPsbt[]
  numbered?: boolean // by PSBT as well as by input, where several are named together
}

// The wallet's own inscriptions a PSBT sends to someone else, then those it sends to one of the
// wallet's payment addresses, then those that stay but that the inputs it doesn't sign can give
// children, named beside its warnings. An output lists only the first 20 that land on it, a site
// orders the inputs and the outputs fold past their first 10, so its output's row could leave one
// of the wallet's own named by nothing but its input.
function OwnInscriptionLists({ psbts, numbered = false }: OwnInscriptionListsProps) {
  const labelled = (spentBy: (psbt: ApprovalPsbt) => SpentInscriptionNames[]) =>
    psbts.flatMap((psbt, position) =>
      spentBy(psbt).map((coin) => ({
        ...coin,
        label: numbered ? `PSBT ${position + 1}, input ${coin.input}` : `Input ${coin.input}`,
      })),
    )

  return (
    <>
      <InscriptionList
        title="Yours, going to someone else"
        coins={labelled(({ leavingInscriptions }) => leavingInscriptions)}
        testId="approval-leaving-inscriptions"
      />
      <InscriptionList
        title="Yours, going to one of your payment addresses"
        coins={labelled(({ unprotectedInscriptions }) => unprotectedInscriptions)}
        testId="approval-unprotected-inscriptions"
      />
      <InscriptionList
        title="Yours, that can get child inscriptions"
        coins={labelled(({ possibleParents }) => possibleParents)}
        testId="approval-possible-parents"
      />
    </>
  )
}

type InscriptionListProps = {
  title: string
  coins: (SpentInscriptionNames & { label: string })[]
  testId: string
}

function InscriptionList({ title, coins, testId }: InscriptionListProps) {
  if (coins.length === 0) return null

  return (
    <Section label={title}>
      <ul class={`flex flex-col divide-y divide-line ${groupClass}`} data-testid={testId}>
        {coins.map(({ label, inscriptions, inscriptionCount }) => (
          <li key={label} class="flex flex-col gap-1.5 px-3 py-2.5 text-xs">
            <span class="font-medium">{label}</span>
            <InscriptionNames inscriptions={inscriptions} count={inscriptionCount} />
          </li>
        ))}
      </ul>
    </Section>
  )
}

type OutputRowProps = { output: PaidOutput; layout: WalletLayout; children?: ComponentChildren }

function OutputRow({ output, layout, children }: OutputRowProps) {
  return (
    <li class="flex flex-col gap-1 px-3 py-2.5">
      <span class="flex justify-between gap-3 text-xs">
        <span class="font-medium">{ownLabelOf(output.own, layout)}</span>
        <span class="tabular-nums">{formatBitcoin(BigInt(output.value))} BTC</span>
      </span>
      <OutputAddress address={output.address} script={output.script ?? null} />
      {children}
    </li>
  )
}
