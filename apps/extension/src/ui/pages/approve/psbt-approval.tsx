import type { WalletLayout } from '@saffron/core'
import {
  formatBitcoin,
  formatFeeRate,
  groupClass,
  InscriptionNames,
  inscriptionNoun,
  Notice,
} from '@saffron/ui'
import type {
  ApprovalPsbt,
  ApprovalView,
  SpentInscriptionNames,
} from '../../../shared/approval-types'
import { CoinAmount } from '../../components/coin-row'
import { ledgerListingNotice, ledgerPsbtPassMessage } from '../../format/ledger'
import { firstOutputCount, useFirstRows } from '../../hooks/first-rows'
import { signPsbtsOnLedger } from '../../ledger/ledger-device'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout, Section } from './approval-layout'
import { signOnLedgerLabel, useLedgerStep } from './ledger-step'
import { OutputRow, ownLabelOf } from './output-address'

type PsbtView = Extract<ApprovalView, { kind: 'sign-psbt' }>

export function PsbtApproval({ view, actions }: { view: PsbtView; actions: ApprovalActions }) {
  const ledgerStep = useLedgerStep()
  const several = view.psbts.length > 1
  const { ledger } = view
  const specialSighashOnLedger =
    ledger !== null && view.psbts.some((psbt) => psbt.commitment !== 'whole')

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
      {specialSighashOnLedger && <Notice tone="warning">{ledgerListingNotice}</Notice>}
      {view.psbts.map((psbt, position) => (
        // Two PSBTs can share a txid, and a window's PSBTs never move.
        <div key={position} class="flex flex-col gap-4" data-testid="approval-psbt">
          {several && <h2 class="text-sm font-semibold">PSBT {position + 1}</h2>}
          {psbt.commitment === 'listing' ? (
            <>
              <Warnings warnings={ownWarningsOf(psbt)} />
              <Warnings warnings={psbt.otherNotices} />
              <OwnInscriptionLists psbts={[psbt]} />
              <ListingDetails psbt={psbt} layout={view.layout} />
            </>
          ) : (
            <TransactionDetails psbt={psbt} layout={view.layout} />
          )}
        </div>
      ))}
    </ApprovalLayout>
  )
}

// Only independent whole transactions can be summed. An incoming payment can settle separately.
function Summary({ psbts, layout }: { psbts: ApprovalPsbt[]; layout: WalletLayout }) {
  const canTotal = psbts.every(
    ({ commitment, sharesInput, leaving }) =>
      commitment === 'whole' && !sharesInput && leaving !== null,
  )
  let wholeSpend = 0n
  const payments: { number: number; proposed: boolean; leaving: string | null }[] = []
  for (const [position, { commitment, leaving }] of psbts.entries()) {
    if (canTotal && leaving !== null) {
      const amount = BigInt(leaving)
      if (amount > 0n) wholeSpend += amount
    } else if (commitment !== 'listing') {
      payments.push({ number: position + 1, proposed: commitment === 'partial', leaving })
    }
  }
  const listed = psbts.flatMap((psbt, position) =>
    psbt.listings.map((listing) => ({ position, listing })),
  )
  const warnings = psbts.flatMap((psbt, position) =>
    ownWarningsOf(psbt).map((warning) => `PSBT ${position + 1}: ${warning}`),
  )
  const { shown, showAll } = useFirstRows(listed)

  if (wholeSpend === 0n && !payments.length && !listed.length && !warnings.length) return null

  return (
    <div class="flex flex-col gap-4" data-testid="approval-summary">
      {wholeSpend > 0n && (
        <Section label="Whole transactions">
          <dl class="text-sm">
            <LeavingRow leaving={wholeSpend} testId="approval-summary-leaving" />
          </dl>
        </Section>
      )}
      {payments.length > 0 && (
        <Section label="Payments">
          <ul class="text-sm">
            {payments.map(({ number, proposed, leaving }) => (
              <li key={number} class="flex justify-between gap-3">
                <span>
                  PSBT {number}
                  {proposed && ' (proposed)'}
                </span>
                {leaving === null ? (
                  'Spend unknown'
                ) : (
                  <span>
                    <CoinAmount sats={-BigInt(leaving)} signed /> BTC
                  </span>
                )}
              </li>
            ))}
          </ul>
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
              {psbt.commitment === 'partial' &&
                ' The sale can go through even if the other proposed payments never happen.'}
            </p>
          </Section>
        </div>
      ))}
    </>
  )
}

function TransactionDetails({ psbt, layout }: DetailsProps) {
  const partial = psbt.commitment === 'partial'
  const signing = psbt.inputs.filter(({ signs }) => signs)
  const signingRows = useFirstRows(signing, psbt.txid, firstOutputCount)
  const { shown, showAll } = useFirstRows(psbt.outputs, psbt.txid, firstOutputCount)

  return (
    <>
      {partial && <Warnings warnings={ownWarningsOf(psbt)} />}
      <Section label="You sign">
        <p class="text-sm" data-testid="approval-signing">
          {signing.length} of {psbt.inputs.length} inputs,{' '}
          {formatBitcoin(signing.reduce((total, input) => total + BigInt(input.value ?? 0), 0n))}{' '}
          BTC
        </p>
        {partial && (
          <>
            <ul class={`flex flex-col divide-y divide-line ${groupClass}`}>
              {signingRows.shown.map((input) => (
                <li key={input.index} class="flex flex-col gap-1 px-3 py-2.5 text-xs">
                  <span>
                    Input {input.index} · {formatBitcoin(BigInt(input.value ?? 0))} BTC
                  </span>
                  <span class="break-all font-mono">{input.outpoint}</span>
                  {input.inscriptions?.map((id) => (
                    <span key={id} class="break-all font-mono">
                      Inscription {id}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
            {signingRows.showAll}
          </>
        )}
      </Section>
      {psbt.fee !== null && (
        <Section label={partial ? 'Proposed cost' : 'Cost'}>
          <dl class="flex flex-col gap-1.5 text-sm">
            <div class="flex justify-between gap-3">
              <dt class="text-content-muted">Fee</dt>
              <dd class="tabular-nums">
                {formatBitcoin(BigInt(psbt.fee))} BTC
                {psbt.feeRate !== null && `, about ${formatFeeRate(psbt.feeRate)}`}
              </dd>
            </div>
            {psbt.leaving !== null && (
              <LeavingRow leaving={BigInt(psbt.leaving)} testId="approval-leaving" />
            )}
          </dl>
        </Section>
      )}
      {!partial && <Warnings warnings={ownWarningsOf(psbt)} />}
      <OwnInscriptionLists psbts={[psbt]} />
      <Warnings warnings={psbt.otherNotices} />
      {psbt.listings.length > 0 && <ListingDetails psbt={psbt} layout={layout} />}
      <Section label={partial ? 'Proposed outputs' : 'Sends'}>
        <ul
          class={`flex flex-col divide-y divide-line ${groupClass}`}
          data-testid="approval-outputs"
        >
          {shown.map((output) => (
            <OutputRow key={output.index} output={output} layout={layout}>
              {partial && <span class="text-xs text-content-muted">Output {output.index}</span>}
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
        `You signed a listing containing this coin with a payout of ${formatBitcoin(BigInt(price))} BTC on ${new Date(signedAt).toLocaleDateString()}.`,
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

// Name the wallet's inscriptions beside their warnings. A carrier can go to fees, and the
// site controls which inputs land first in an output's list of at most 20 inscriptions.
function OwnInscriptionLists({ psbts, numbered = false }: OwnInscriptionListsProps) {
  const labelled = (spentBy: (psbt: ApprovalPsbt) => SpentInscriptionNames[]) =>
    psbts.flatMap((psbt, position) =>
      spentBy(psbt).map((coin) => {
        const input = numbered ? `PSBT ${position + 1}, input ${coin.input}` : `Input ${coin.input}`
        const label =
          coin.proposedOutput === undefined
            ? input
            : `${input} → proposed output ${coin.proposedOutput}`
        return { ...coin, label }
      }),
    )

  return (
    <>
      <InscriptionList
        title="Your inscriptions at risk"
        coins={labelled(({ atRiskInscriptions }) => atRiskInscriptions)}
        testId="approval-at-risk-inscriptions"
      />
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
