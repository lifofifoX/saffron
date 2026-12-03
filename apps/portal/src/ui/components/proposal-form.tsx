import type { FeeOptions } from '@saffron/chain'
import { outpointOf, transactionIdOf } from '@saffron/core'
import { refreshPathIndexes } from '@saffron/miniscript'
import type { ProposalDraftHandoff, ProposalFeeChoice } from '@saffron/provider'
import {
  AmountInput,
  Button,
  ChoiceRow,
  changeWaitsAgainMessage,
  choiceClasses,
  formatBitcoin,
  groupClass,
  InscriptionNames,
  type MaximumAmount,
  Notice,
  parseBitcoinAmount,
  Select,
  spendConditionsOf,
  spendPathRow,
  TextInput,
  trackClass,
  unknownMaximum,
  waitsAgain,
  waitsAgainMessage,
} from '@saffron/ui'
import { useLayoutEffect, useMemo, useState } from 'preact/hooks'
import type { SetupEvent, WalletEvent } from '../../events/wallet-events'
import { inscriptionCoinLabel } from '../../format/inscription-coin'
import type { BuiltWallet } from '../../setup/wallet-setup'
import {
  type DraftContext,
  draftLocks,
  draftProposal,
  freeInscriptionCoins,
  inscriptionTakenMessage,
  isLockedDraftCoin,
  lockedPickMessage,
  maximumAmount,
  noFreeInscriptionMessage,
  type ProposalDraft,
  replacementFeeRate,
} from '../../spend/new-proposal'
import {
  fieldsOfHandoff,
  type InscriptionPick,
  type ProposalFields,
  pickedCoin,
  pickOf,
} from '../../spend/proposal-fields'
import { ownAddressOf, type ProposalView, replaceableOf } from '../../spend/proposal-views'
import { isRefreshPlan } from '../../spend/refresh'
import { pathChoices, type Spending } from '../../spend/spending'
import { errorMessage } from '../error-message'
import type { ProposalRef } from '../routes'

type SendKind = ProposalDraft['send']['kind']

type ProposalFormProps = {
  setup: SetupEvent
  wallet: BuiltWallet
  spending: Spending
  replacing: ProposalView | null
  refreshPath: number | null // opens the form as a refresh along this path
  handoffDraft?: ProposalDraftHandoff | null // a payment from Saffron's Send, which fills the form
  keptFields?: ProposalFields | null // what that payment's form read when it last closed
  onFieldsChange?: (fields: ProposalFields) => void
  post: (event: WalletEvent) => Promise<void>
  done: (posted: ProposalRef | null) => void // null when the member keeps things as they were
}

const feeChoices: { value: ProposalFeeChoice; label: string }[] = [
  { value: 'slow', label: 'Slow' },
  { value: 'normal', label: 'Normal' },
  { value: 'fast', label: 'Fast' },
]

export function ProposalForm({
  setup,
  wallet,
  spending,
  replacing,
  refreshPath,
  handoffDraft = null,
  keptFields = null,
  onFieldsChange,
  post,
  done,
}: ProposalFormProps) {
  // A payment drafted in Saffron leaves the coins locked there alone, whatever the form changes.
  const context = useMemo(
    () => ({
      analysis: wallet.analysis,
      network: setup.network,
      read: spending.read,
      views: spending.views,
      lockedOutpoints: draftLocks(handoffDraft, spending.read),
    }),
    [wallet, setup, spending, handoffDraft],
  )
  const inscriptionCoins = useMemo(
    () => freeInscriptionCoins(context, replacing),
    [context, replacing],
  )
  // The form starts from it once; later reads change only what it offers. A payment from Saffron
  // fills it as the member left it, when its form was open before.
  const [initial] = useState(() =>
    replacing
      ? replacementDraft(spending.views, replacing, spending.fees)
      : refreshPath !== null
        ? refreshDraft(refreshPath)
        : (keptFields ?? (handoffDraft ? fieldsOfHandoff(handoffDraft) : null)),
  )
  const [kind, setKind] = useState<SendKind>(initial?.kind ?? 'bitcoin')
  const [recipient, setRecipient] = useState(initial?.recipient ?? '')
  const [amount, setAmount] = useState(initial?.amount ?? '')
  const [sendMax, setSendMax] = useState(initial?.sendMax ?? false)
  // Picked when the member chooses to send an inscription. A later read can take that coin away,
  // which stops the send instead of switching to another coin.
  const [inscription, setInscription] = useState<InscriptionPick | null>(
    initial?.inscription ?? null,
  )
  const inscriptionCoin = pickedCoin(inscriptionCoins, inscription)
  const inscriptionProblem =
    kind !== 'inscription' || inscriptionCoin
      ? null
      : inscriptionCoins.length === 0
        ? noFreeInscriptionMessage
        : inscriptionTakenMessage
  const pickLockedInSaffron =
    kind === 'inscription' &&
    inscriptionCoin !== null &&
    isLockedDraftCoin(handoffDraft, inscriptionCoin.outpoint)
  const [fee, setFee] = useState<ProposalFeeChoice>(initial?.fee ?? 'normal')
  const feeRate = useMemo(
    () =>
      replacing
        ? replacementFeeRate(spending.views, replacing, spending.fees[fee])
        : spending.fees[fee],
    [spending, replacing, fee],
  )
  const choices = useMemo(() => {
    const refreshPaths = refreshPathIndexes(wallet.analysis, spending.read)

    return pathChoices(context, feeRate).filter(
      (choice) => kind !== 'refresh' || refreshPaths.includes(choice.pathIndex),
    )
  }, [wallet, spending, context, feeRate, kind])
  // Until the member picks a path, the first one with coins ready, as of the latest read.
  const [pickedPath, setPickedPath] = useState<number | null>(initial?.pathIndex ?? null)
  const pathIndex =
    pickedPath ??
    choices.find((choice) => choice.ready > 0n)?.pathIndex ??
    choices[0]?.pathIndex ??
    null
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Told before the form can close under the member, as it does when a read of the chain fails.
  useLayoutEffect(() => {
    onFieldsChange?.({
      kind,
      recipient,
      amount,
      sendMax,
      inscription,
      fee,
      pathIndex: pickedPath,
    })
  }, [kind, recipient, amount, sendMax, inscription, fee, pickedPath])

  const parsedAmount = sendMax || amount === '' ? null : parseBitcoinAmount(amount)
  const trimmedRecipient = recipient.trim()
  const maximum = useMemo(() => {
    if (!sendMax || kind !== 'bitcoin') return null
    if (pathIndex === null) return unknownMaximum

    return maximumOf({ recipient: trimmedRecipient, feeRate, pathIndex, replacing }, context)
  }, [sendMax, kind, pathIndex, trimmedRecipient, feeRate, replacing, context])
  const labelOf = (position: number) => wallet.keyNames[position] ?? ''
  const older = pathIndex === null ? null : (wallet.analysis.paths[pathIndex]?.older ?? null)
  const paysItself = kind !== 'refresh' && ownAddressOf(spending.read)(trimmedRecipient) !== null
  // Only a send of everything leaves no change.
  const paysChange = kind === 'inscription' || (kind === 'bitcoin' && !sendMax)

  function chooseKind(next: SendKind) {
    const [first] = inscriptionCoins

    setKind(next)

    if (next === 'inscription' && inscription === null && first) setInscription(pickOf(first))
  }

  function pickInscription(inscriptionId: string) {
    const coin = inscriptionCoins.find((offered) => offered.inscriptionId === inscriptionId)

    if (coin) setInscription(pickOf(coin))
  }

  async function propose(event: Event) {
    event.preventDefault()
    setWorking(true)
    setError(null)

    try {
      if (pathIndex === null) throw new Error('Choose how to spend from this wallet')
      if (kind === 'bitcoin' && !sendMax && parsedAmount?.sats == null) {
        throw new Error(parsedAmount?.error ?? 'Enter an amount in BTC')
      }
      if (inscriptionProblem) throw new Error(inscriptionProblem)

      const proposal = draftProposal(
        {
          send:
            kind === 'bitcoin'
              ? { kind, amount: sendMax ? 'max' : (parsedAmount?.sats ?? 0n) }
              : kind === 'inscription'
                ? { kind, inscriptionId: inscriptionCoin?.inscriptionId ?? '' }
                : { kind },
          recipient: trimmedRecipient,
          feeRate,
          pathIndex,
          replacing,
        },
        context,
      )

      await post(proposal)
      done({ txid: transactionIdOf(proposal.transaction), pathIndex })
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setWorking(false)
    }
  }

  return (
    <form class={`flex flex-col gap-5 p-5 ${groupClass}`} onSubmit={propose}>
      <div class="flex flex-col gap-1">
        <h3 class="text-[15px] font-semibold">
          {replacing ? 'Replace proposal' : kind === 'refresh' ? 'Refresh coins' : 'New proposal'}
        </h3>
        {replacing && (
          <p class="text-xs text-content-muted">Same coins, higher fee. Only one can confirm.</p>
        )}
        {kind === 'refresh' && (
          <p class="text-xs text-content-muted" data-testid="refresh-proposal">
            Sends these coins back to the wallet, restarting their timelocks.
          </p>
        )}
      </div>
      {(inscriptionCoins.length > 0 || kind === 'inscription') &&
        !replacing &&
        kind !== 'refresh' && (
          <ChoiceRow
            choices={[
              { value: 'bitcoin', label: 'Send bitcoin' },
              { value: 'inscription', label: 'Send an inscription' },
            ]}
            selected={kind}
            onSelect={chooseKind}
          />
        )}
      {kind !== 'refresh' && (
        <TextInput
          label="Recipient"
          value={recipient}
          monospace
          placeholder="Bitcoin address"
          onValueChange={setRecipient}
        />
      )}
      {kind === 'bitcoin' && (
        <AmountInput
          amount={amount}
          maximum={maximum}
          error={parsedAmount?.error}
          onAmountChange={setAmount}
          onMaximumChange={setSendMax}
        />
      )}
      {kind === 'inscription' && (
        <div class="flex flex-col gap-1.5">
          <span class="text-xs font-medium text-content-muted">Inscription</span>
          <Select
            label="Inscription"
            size="medium"
            options={[
              ...(inscriptionCoin
                ? []
                : [{ value: '', label: 'Pick an inscription', disabled: true }]),
              ...inscriptionCoins.map((coin) => ({
                value: coin.inscriptionId,
                label: inscriptionCoinLabel(coin),
              })),
            ]}
            selected={inscriptionCoin?.inscriptionId ?? ''}
            disabled={replacing !== null}
            onSelect={pickInscription}
          />
          {inscriptionCoin && (
            <InscriptionNames
              inscriptions={inscriptionCoin.inscriptions.map((id) => ({ id, number: null }))}
              count={inscriptionCoin.inscriptionCount}
              testId="picked-inscriptions"
            />
          )}
        </div>
      )}
      {waitsAgain(paysItself, older) && <Notice tone="warning">{waitsAgainMessage}</Notice>}
      {waitsAgain(paysChange, older) && <Notice tone="warning">{changeWaitsAgainMessage}</Notice>}
      {inscriptionProblem && <Notice>{inscriptionProblem}</Notice>}
      {pickLockedInSaffron && <Notice tone="warning">{lockedPickMessage}</Notice>}
      {kind === 'inscription' && inscriptionCoin && inscriptionCoin.inscriptionCount > 1 && (
        <Notice tone="warning">
          This coin carries {inscriptionCoin.inscriptionCount.toLocaleString('en-US')} inscriptions.
          They all go to the recipient together.
        </Notice>
      )}
      <div class="flex flex-col gap-1.5">
        <span class="text-xs font-medium text-content-muted">Spend with</span>
        <ul class={`flex flex-col ${trackClass}`}>
          {choices.map((choice) => {
            const path = wallet.analysis.paths[choice.pathIndex]

            if (!path) return null

            const row = spendPathRow(spendConditionsOf(path), labelOf, spending.read)

            return (
              <li key={choice.pathIndex}>
                <button
                  type="button"
                  aria-pressed={choice.pathIndex === pathIndex}
                  disabled={replacing !== null}
                  onClick={() => setPickedPath(choice.pathIndex)}
                  class={`flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2.5 text-left text-sm disabled:opacity-60 ${choiceClasses(choice.pathIndex === pathIndex)}`}
                >
                  <span class="flex min-w-0 flex-col gap-0.5">
                    <span class="font-medium text-content">{row.who}</span>
                    {row.when && (
                      <span class="text-xs text-accent-strong tabular-nums">
                        {row.when}
                        {row.estimate && <span class="text-content-faint"> · {row.estimate}</span>}
                      </span>
                    )}
                  </span>
                  <span class="shrink-0 font-mono text-xs text-content-muted tabular-nums">
                    {formatBitcoin(choice.ready)} BTC ready
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
      <div class="flex flex-col gap-1.5">
        <span class="text-xs font-medium text-content-muted">
          Fee {feeRate} sat/vB
          {feeRate > spending.fees[fee]
            ? ', the least that replaces the old one'
            : spending.fees.estimated
              ? ''
              : ', fixed rates on this network'}
        </span>
        <ChoiceRow choices={feeChoices} selected={fee} onSelect={setFee} />
      </div>
      {error && <Notice>{error}</Notice>}
      <div class="flex gap-2">
        <Button type="submit" loading={working} disabled={inscriptionProblem !== null}>
          {replacing ? 'Propose replacement' : 'Propose'}
        </Button>
        <Button variant="ghost" disabled={working} onClick={() => done(null)}>
          {replacing ? 'Keep the old one' : 'Cancel'}
        </Button>
      </div>
    </form>
  )
}

// What Max sends from the latest read, or why it can send nothing.
function maximumOf(draft: Omit<ProposalDraft, 'send'>, context: DraftContext): MaximumAmount {
  try {
    return { sats: maximumAmount(draft, context), error: null }
  } catch (caught) {
    return { sats: null, error: errorMessage(caught) }
  }
}

function refreshDraft(pathIndex: number): ProposalFields {
  return {
    kind: 'refresh',
    recipient: '',
    amount: '',
    sendMax: false,
    inscription: null,
    fee: 'normal',
    pathIndex,
  }
}

// The same payment at the first fee choice that outbids it on its own, or Fast. A payment without
// change may have been a send of everything or one whose change was too small to keep, so the
// amount stays as it was and the member picks Max again for a sweep.
function replacementDraft(
  views: readonly ProposalView[],
  view: ProposalView,
  fees: FeeOptions,
): ProposalFields | null {
  const replaced = replaceableOf(view)

  if (!replaced) return null

  const { pathIndex } = replaced
  const { plan } = replaced.checked
  const [first] = plan.outputs
  const [sent] = plan.inputs
  const [sentInscription] = sent?.inscriptions ?? []
  const payment = plan.outputs.find((output) => output.kind !== 'change')
  const fee =
    feeChoices.find(
      (choice) => replacementFeeRate(views, view, fees[choice.value]) === fees[choice.value],
    )?.value ?? 'fast'

  if (isRefreshPlan(plan)) {
    return { ...refreshDraft(pathIndex), fee }
  }

  if (first?.kind === 'inscription') {
    return {
      kind: 'inscription',
      recipient: first.address,
      amount: '',
      sendMax: false,
      inscription:
        sent && sentInscription
          ? { inscriptionId: sentInscription, outpoint: outpointOf(sent) }
          : null,
      fee,
      pathIndex,
    }
  }

  return {
    kind: 'bitcoin',
    recipient: payment?.address ?? '',
    amount: payment ? formatBitcoin(payment.value, { grouped: false }) : '',
    sendMax: false,
    inscription: null,
    fee,
    pathIndex,
  }
}
