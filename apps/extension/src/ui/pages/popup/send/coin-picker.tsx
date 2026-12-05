import { type Signal, useSignal } from '@preact/signals'
import {
  Button,
  Checkbox,
  CheckIcon,
  ChevronRightIcon,
  formatBitcoin,
  groupClass,
  Notice,
  type Tab,
  Tabs,
  useFocusOnMount,
} from '@saffron/ui'
import { useEffect, useMemo, useState } from 'preact/hooks'
import type { CoinPicks, SnapshotInscription, SnapshotUtxo } from '../../../../shared/wallet-types'
import { CoinRowContent } from '../../../components/coin-row'
import { CoinSortMenu } from '../../../components/coin-sort-menu'
import { deferredWideRowClass } from '../../../components/list-classes'
import { Screen } from '../../../components/screen'
import {
  type CoinSort,
  coinSortLabels,
  needsPickSheet,
  type SendGroup,
  sendGroupOf,
  sortCoins,
} from '../../../format/coin-order'
import { inscriptionsByCoin } from '../../../format/coin-summary'
import { useFirstRows } from '../../../hooks/first-rows'
import { coinLabels, snapshot } from '../../../stores/app'
import { KeptCoinSheet } from './kept-coin-sheet'

const groupLooks: { value: SendGroup; label: string; dot: string }[] = [
  { value: 'available', label: 'Available', dot: 'bg-bitcoin' },
  { value: 'protected', label: 'Protected', dot: 'bg-success' },
]

const noInscriptions: readonly SnapshotInscription[] = []

const emptyPicks: CoinPicks = { outpoints: [], confirmed: [], confirmedPending: [] }

// The picks among the coins the latest snapshot still lists; a spent coin drops out.
export function currentPicks(picks: CoinPicks, utxos: readonly SnapshotUtxo[]): CoinPicks {
  const listed = new Set(utxos.map((utxo) => utxo.outpoint))

  return {
    outpoints: picks.outpoints.filter((outpoint) => listed.has(outpoint)),
    confirmed: picks.confirmed.filter((outpoint) => listed.has(outpoint)),
    confirmedPending: picks.confirmedPending.filter((outpoint) => listed.has(outpoint)),
  }
}

export function droppedPicksMessage(count: number): string {
  return count === 1
    ? "A coin you picked was spent or left this wallet, so it's no longer picked."
    : `${count} coins you picked were spent or left this wallet, so they're no longer picked.`
}

export function pickedValue(picks: CoinPicks, utxos: readonly SnapshotUtxo[]): bigint {
  const picked = new Set(picks.outpoints)
  let total = 0n

  for (const utxo of utxos) {
    if (picked.has(utxo.outpoint)) total += BigInt(utxo.value)
  }

  return total
}

function coinCount(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'coin' : 'coins'}`
}

export function CoinPickerLink({
  picks,
  dropped,
  autoFocus = false,
  disabled = false,
  onClick,
}: {
  picks: CoinPicks | null
  dropped: number
  autoFocus?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  const button = useFocusOnMount<HTMLButtonElement>(autoFocus)

  return (
    <>
      <button
        type="button"
        ref={button}
        disabled={disabled}
        onClick={onClick}
        class={`flex min-h-11 shrink-0 items-center gap-2 px-3.5 text-left text-sm disabled:opacity-50 ${groupClass}`}
      >
        <span>Coins</span>
        <span class="ml-auto text-content-muted">
          {picks ? `${coinCount(picks.outpoints.length)} selected` : 'Automatic'}
        </span>
        <span class="text-content-muted">
          <ChevronRightIcon />
        </span>
      </button>
      {dropped > 0 && <Notice tone="warning">{droppedPicksMessage(dropped)}</Notice>}
    </>
  )
}

// A separate page of Send. Coins are selectable right away; edits live in the picker draft until
// applied, and clearing back to none switches a manual selection back to automatic.
export function CoinPicker({
  coins,
  applied,
  utxos,
  available,
  target,
  sendMax,
  onChange,
  onBack,
  onApply,
}: {
  coins: CoinPicks | null
  applied: boolean // whether Send currently has manual picks applied
  utxos: readonly SnapshotUtxo[]
  available: string | undefined // spendable on the selected path for a miniscript wallet
  target: bigint | null // valid positive send amount in SATS, when entered on Send
  sendMax: boolean
  onChange: (picks: CoinPicks | null) => void
  onBack: () => void
  onApply: (picks: CoinPicks | null) => void
}) {
  const picks = useMemo(() => (coins ? currentPicks(coins, utxos) : null), [coins, utxos])
  const pickedCount = picks?.outpoints.length ?? 0
  const pickedSet = useMemo(() => new Set(picks?.outpoints ?? []), [picks])
  const dropped = coins && picks ? coins.outpoints.length - picks.outpoints.length : 0
  const pickedTotal = useMemo(() => (picks ? pickedValue(picks, utxos) : 0n), [picks, utxos])
  const asked = useSignal<string | null>(null)
  const labels = coinLabels.value
  const tipHeight = snapshot.value?.tipHeight
  const snapshotInscriptions = snapshot.value?.inscriptions ?? []
  const inscriptions = useMemo(
    () => inscriptionsByCoin(snapshotInscriptions),
    [snapshotInscriptions],
  )
  const [group, setGroup] = useState<SendGroup>('available')
  const [sort, setSort] = useState<CoinSort>('largest')

  const grouped = useMemo(() => utxos.some((utxo) => sendGroupOf(utxo) === 'protected'), [utxos])
  const listed = useMemo(
    () => sortCoins(grouped ? utxos.filter((utxo) => sendGroupOf(utxo) === group) : utxos, sort),
    [utxos, grouped, group, sort],
  )
  const { shown, showAll } = useFirstRows(listed, group)
  const tabs: Tab<SendGroup>[] = useMemo(() => {
    const counts: Record<SendGroup, number> = { available: 0, protected: 0 }
    const pickedGroups: Record<SendGroup, boolean> = { available: false, protected: false }

    for (const utxo of utxos) {
      const bucket = sendGroupOf(utxo)
      counts[bucket] += 1
      if (!pickedGroups[bucket] && pickedSet.has(utxo.outpoint)) pickedGroups[bucket] = true
    }

    return groupLooks.map((look) => {
      const picked = pickedGroups[look.value]

      return {
        value: look.value,
        label: look.label,
        count: counts[look.value],
        ...(picked ? { accessibleNote: 'with picks' } : {}),
        icon: picked ? (
          <span class="-mx-[3px] shrink-0 text-accent-strong" data-testid="group-picked">
            <CheckIcon size={12} />
          </span>
        ) : (
          <span class={`size-1.5 shrink-0 rounded-full ${look.dot}`} aria-hidden="true" />
        ),
      }
    })
  }, [utxos, pickedSet])

  function toggle(utxo: SnapshotUtxo) {
    const base = picks ?? emptyPicks

    if (pickedSet.has(utxo.outpoint)) {
      const outpoints = base.outpoints.filter((outpoint) => outpoint !== utxo.outpoint)

      if (outpoints.length === 0) {
        onChange(null)
        return
      }

      onChange({
        outpoints,
        confirmed: base.confirmed.filter((outpoint) => outpoint !== utxo.outpoint),
        confirmedPending: base.confirmedPending.filter((outpoint) => outpoint !== utxo.outpoint),
      })
      return
    }

    if (needsPickSheet(utxo)) {
      asked.value = utxo.outpoint
      return
    }

    onChange({ ...base, outpoints: [...base.outpoints, utxo.outpoint] })
  }

  function confirm(utxo: SnapshotUtxo) {
    asked.value = null

    if (pickedSet.has(utxo.outpoint)) return

    const base = picks ?? emptyPicks
    const { outpoint } = utxo
    const isProtected = sendGroupOf(utxo) === 'protected'

    onChange({
      outpoints: [...base.outpoints, outpoint],
      confirmed: isProtected ? [...base.confirmed, outpoint] : base.confirmed,
      confirmedPending: utxo.pending ? [...base.confirmedPending, outpoint] : base.confirmedPending,
    })
  }

  function apply() {
    if (pickedCount === 0 && !applied) return

    onApply(pickedCount > 0 ? picks : null)
  }

  const groupBar =
    group === 'protected' || listed.length > 1 ? (
      <div class="flex min-h-8 items-center justify-between gap-2">
        <span class="text-xs text-content-muted">
          {group === 'protected' ? 'Kept out of automatic sends' : `${coinSortLabels[sort]} first`}
        </span>
        {listed.length > 1 && <CoinSortMenu sort={sort} onSort={setSort} />}
      </div>
    ) : undefined

  const coinList =
    listed.length === 0 ? (
      <p class="py-8 text-center text-sm text-content-muted">No available coins yet.</p>
    ) : (
      <ul class="@container -mx-2 flex flex-col" aria-label="Coins to spend">
        {shown.map((utxo) => {
          const picked = pickedSet.has(utxo.outpoint)

          return (
            <li key={utxo.outpoint} class={deferredWideRowClass}>
              <label
                class={[
                  'flex h-14 cursor-pointer items-center gap-3 rounded-group px-2 transition-colors',
                  picked ? 'bg-content/8' : 'hover:bg-content/5',
                ].join(' ')}
              >
                <Checkbox
                  checked={picked}
                  label={`Pick coin ${utxo.outpoint}`}
                  onCheckedChange={() => toggle(utxo)}
                />
                <CoinRowContent
                  utxo={utxo}
                  inscriptions={inscriptions.get(utxo.outpoint) ?? noInscriptions}
                  label={labels[utxo.outpoint]}
                  detailed
                  tipHeight={tipHeight}
                />
              </label>
            </li>
          )
        })}
      </ul>
    )

  return (
    <Screen
      title="Choose coins"
      walletHeader="full"
      onBack={onBack}
      footer={
        <>
          <PickerStatus
            pickedCount={pickedCount}
            pickedTotal={pickedTotal}
            applied={applied}
            available={available}
            target={target}
            sendMax={sendMax}
            onClear={() => onChange(null)}
          />
          <Button fullWidth disabled={pickedCount === 0 && !applied} onClick={apply}>
            {pickedCount > 0
              ? `Use ${coinCount(pickedCount)}`
              : applied
                ? 'Use automatic selection'
                : 'Choose coins to use'}
          </Button>
        </>
      }
    >
      {dropped > 0 && <Notice tone="warning">{droppedPicksMessage(dropped)}</Notice>}
      {utxos.length === 0 && (
        <p class="py-10 text-center text-sm text-content-muted">No coins to choose yet.</p>
      )}
      {utxos.length > 0 && grouped && (
        <Tabs
          label="Coins to show"
          tabs={tabs}
          selected={group}
          onSelect={setGroup}
          barClass="sticky -top-1 z-10 -mx-4 flex flex-col gap-1 bg-canvas px-4 pt-1 pb-1"
          bar={groupBar}
          panelClass="-mt-3 flex flex-col gap-2"
        >
          {coinList}
          {showAll}
        </Tabs>
      )}
      {utxos.length > 0 && !grouped && (
        <>
          <div class="sticky -top-1 z-10 -mx-4 flex min-h-9 items-center justify-between gap-2 bg-canvas px-4 py-1">
            <span class="text-xs text-content-muted">{coinCount(utxos.length)}</span>
            {utxos.length > 1 && <CoinSortMenu sort={sort} onSort={setSort} />}
          </div>
          <div class="-mt-3 flex flex-col gap-2">
            {coinList}
            {showAll}
          </div>
        </>
      )}
      <ConfirmingCoinSheet
        asked={asked}
        utxos={utxos}
        inscriptions={inscriptions}
        onConfirm={confirm}
      />
    </Screen>
  )
}

function PickerStatus({
  pickedCount,
  pickedTotal,
  applied,
  available,
  target,
  sendMax,
  onClear,
}: {
  pickedCount: number
  pickedTotal: bigint
  applied: boolean
  available: string | undefined
  target: bigint | null
  sendMax: boolean
  onClear: () => void
}) {
  const availableText = available !== undefined ? `${formatBitcoin(BigInt(available))} BTC` : null

  if (pickedCount > 0) {
    const hasTarget = !sendMax && target !== null && target > 0n
    const short = hasTarget && pickedTotal < target
    const exact = hasTarget && pickedTotal === target

    return (
      <div class="flex flex-col gap-0.5 tabular-nums" aria-live="polite">
        <div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-sm">
          <p class="text-content-muted">
            Picked:{' '}
            <span class={short || exact ? 'font-medium text-warning' : 'font-medium text-content'}>
              {formatBitcoin(pickedTotal)}
            </span>
            {hasTarget ? ` / ${formatBitcoin(target)} BTC` : ' BTC'}
            {sendMax && ' (Max)'}
          </p>
          <button
            type="button"
            onClick={onClear}
            class="ml-auto text-xs font-medium text-content-muted transition-colors hover:text-content"
          >
            Clear
          </button>
        </div>
        {short && (
          <p class="text-xs text-warning">
            Short by {formatBitcoin(target - pickedTotal)} BTC plus fee.
          </p>
        )}
        {exact && <p class="text-xs text-warning">Pick more to cover the network fee.</p>}
      </div>
    )
  }

  if (!applied && !sendMax && (target === null || target === 0n)) {
    if (!availableText) return null

    return (
      <p class="text-sm text-content-muted tabular-nums" aria-live="polite">
        Available: {availableText}
      </p>
    )
  }

  const heading = applied
    ? 'Automatic selection'
    : sendMax
      ? 'Sending Max'
      : `Sending ${formatBitcoin(target ?? 0n)} BTC`

  return (
    <div
      class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 tabular-nums"
      aria-live="polite"
    >
      <p class={`text-sm ${applied ? 'font-medium text-content' : 'text-content-muted'}`}>
        {heading}
      </p>
      {availableText && <p class="text-xs text-content-faint">{availableText} available</p>}
    </div>
  )
}

// Isolated so opening or closing the kept-coin sheet does not re-render every row in the picker.
function ConfirmingCoinSheet({
  asked,
  utxos,
  inscriptions,
  onConfirm,
}: {
  asked: Signal<string | null>
  utxos: readonly SnapshotUtxo[]
  inscriptions: ReadonlyMap<string, SnapshotInscription[]>
  onConfirm: (coin: SnapshotUtxo) => void
}) {
  const outpoint = asked.value
  // The coin as the latest snapshot has it, so the sheet and its confirmation follow a sync, and
  // close on a coin that left the wallet or needs no sheet any more.
  const confirming = outpoint
    ? (utxos.find((utxo) => utxo.outpoint === outpoint && needsPickSheet(utxo)) ?? null)
    : null

  // A sheet that closed on its own stays closed, though the coin comes back or needs it again.
  useEffect(() => {
    if (outpoint !== null && !confirming) asked.value = null
  }, [outpoint, confirming])

  return (
    <KeptCoinSheet
      coin={confirming}
      inscriptions={
        confirming ? (inscriptions.get(confirming.outpoint) ?? noInscriptions) : noInscriptions
      }
      onConfirm={onConfirm}
      onClose={() => {
        asked.value = null
      }}
    />
  )
}
