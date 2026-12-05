import { type Signal, useSignal } from '@preact/signals'
import { useMemo, useState } from 'preact/hooks'
import type { SnapshotInscription, SnapshotUtxo } from '../../../../shared/wallet-types'
import { type CoinGroup, CoinListBar } from '../../../components/coin-list-bar'
import { CoinRowContent } from '../../../components/coin-row'
import { CoinSortMenu } from '../../../components/coin-sort-menu'
import { type CoinLane, type CoinSort, laneOf, sortCoins } from '../../../format/coin-order'
import { inscriptionsByCoin } from '../../../format/coin-summary'
import {
  coinsElsewhere,
  elsewhereMessage,
  nothingOnPrimaryMessage,
} from '../../../format/coins-elsewhere'
import { bumpTitles } from '../../../format/fee-bump'
import { useFirstRows } from '../../../hooks/first-rows'
import {
  activeWallet,
  coinLabels,
  inscriptionAddressesSetting,
  primaryOrdinalsAddress,
  snapshot,
} from '../../../stores/app'
import { coinLane, storeCoinSort, storedCoinSort } from '../../../stores/coin-view'
import { navigate } from '../../../stores/navigation'
import { CoinSheet } from './coin-sheet'
import { homeListClass, homeRowClass, homeRowItemClass } from './home-row'

const emptyLaneMessages = {
  payment: 'No payment coins yet.',
  ordinals: 'Nothing on your protected address.',
}

const noInscriptions: readonly SnapshotInscription[] = []

// A wallet with an ordinals address lists its payment coins first, and the ordinals address's on
// their own, which Send leaves alone unless the user picks them: the primary one's, or every
// one's once Settings lists all addresses. A coin opens in a sheet. The order's menu sits at the
// end of the bar that switches them, while there are coins to order.
export function CoinsTab() {
  const opened = useSignal<string | null>(null)
  const [sort, setSort] = useState<CoinSort>(storedCoinSort)
  const held = snapshot.value?.utxos ?? []
  const primaryAddress = primaryOrdinalsAddress.value
  const addresses = inscriptionAddressesSetting.value
  const elsewhere = useMemo(
    () => new Set(coinsElsewhere(held, primaryAddress, addresses).map((utxo) => utxo.outpoint)),
    [held, primaryAddress, addresses],
  )
  const utxos = useMemo(
    () => (elsewhere.size === 0 ? held : held.filter((utxo) => !elsewhere.has(utxo.outpoint))),
    [held, elsewhere],
  )
  const snapshotInscriptions = snapshot.value?.inscriptions ?? []
  const inscriptions = useMemo(
    () => inscriptionsByCoin(snapshotInscriptions),
    [snapshotInscriptions],
  )
  const lanes = activeWallet.value?.layout === 'lanes'
  const lane = coinLane.value
  const listed = useMemo(
    () => sortCoins(lanes ? utxos.filter((utxo) => laneOf(utxo) === lane) : utxos, sort),
    [utxos, lanes, lane, sort],
  )
  const { ordinalsCount, plainCount } = useMemo(() => {
    let ordinals = 0
    let plain = 0

    for (const utxo of utxos) {
      if (laneOf(utxo) === 'ordinals') ordinals += 1
      if (utxo.plain) plain += 1
    }

    return { ordinalsCount: ordinals, plainCount: plain }
  }, [utxos])
  const groups: CoinGroup<CoinLane>[] = [
    { value: 'payment', label: 'Payment', dot: 'bg-bitcoin', count: utxos.length - ordinalsCount },
    { value: 'ordinals', label: 'Protected', dot: 'bg-ordinals', count: ordinalsCount },
  ]
  const { shown, showAll } = useFirstRows(listed, lane)
  const leftOut = lane === 'ordinals' && elsewhere.size > 0

  if (held.length === 0) {
    return <p class="py-10 text-center text-sm text-content-muted">No coins yet.</p>
  }

  return (
    <div class="flex flex-col gap-2">
      <CoinListBar
        groups={lanes ? groups : null}
        selected={lane}
        count={utxos.length}
        onSelect={(next) => {
          coinLane.value = next
        }}
        trailing={
          utxos.length > 1 && (
            <CoinSortMenu
              sort={sort}
              onSort={(next) => {
                storeCoinSort(next)
                setSort(next)
              }}
            />
          )
        }
      />
      {listed.length === 0 ? (
        <p class="py-8 text-center text-sm text-content-muted">
          {leftOut ? nothingOnPrimaryMessage : emptyLaneMessages[lane]}
        </p>
      ) : (
        <ul class={homeListClass} aria-label="Coins">
          {shown.map((utxo) => (
            <li key={utxo.outpoint} class={homeRowItemClass}>
              <button
                type="button"
                onClick={() => {
                  opened.value = utxo.outpoint
                }}
                class={homeRowClass}
              >
                <CoinRowContent
                  utxo={utxo}
                  inscriptions={inscriptions.get(utxo.outpoint) ?? noInscriptions}
                  label={coinLabels.value[utxo.outpoint]}
                  tipHeight={snapshot.value?.tipHeight}
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      {showAll}
      {leftOut && (
        <p
          class="text-center text-xs text-balance text-content-muted"
          data-testid="coins-elsewhere"
        >
          {elsewhereMessage(elsewhere.size)}
        </p>
      )}
      {(!lanes || lane === 'payment') && plainCount >= 2 && (
        <button
          type="button"
          onClick={() => navigate({ name: 'consolidate' })}
          class="self-start px-0 py-2 text-xs font-semibold text-accent-strong hover:underline"
        >
          {bumpTitles.consolidate}
        </button>
      )}
      <OpenedCoinSheet opened={opened} utxos={utxos} inscriptions={inscriptions} />
    </div>
  )
}

// Isolated so opening or closing a coin's sheet does not re-render every row in the list.
function OpenedCoinSheet({
  opened,
  utxos,
  inscriptions,
}: {
  opened: Signal<string | null>
  utxos: readonly SnapshotUtxo[]
  inscriptions: ReadonlyMap<string, SnapshotInscription[]>
}) {
  const outpoint = opened.value
  const coin = outpoint ? (utxos.find((utxo) => utxo.outpoint === outpoint) ?? null) : null

  return (
    <CoinSheet
      coin={coin}
      inscriptions={coin ? (inscriptions.get(coin.outpoint) ?? noInscriptions) : noInscriptions}
      onClose={() => {
        opened.value = null
      }}
    />
  )
}
