import { Badge, CopyIconButton, groupClass } from '@saffron/ui'
import { useEffect, useMemo, useRef } from 'preact/hooks'
import type { ListedPaymentAddress, SnapshotUtxo } from '../../../shared/wallet-types'
import { CoinAmount } from '../../components/coin-row'
import { deferredRowClass, listRowButtonClass, listRowClass } from '../../components/list-classes'
import { Screen } from '../../components/screen'
import { shortenAddress } from '../../format/address'
import {
  type AddressCoins,
  coinsByAddress,
  describePaymentAddress,
  type PaymentAddressState,
  payoutAddressLabel,
  usedAddressesNote,
} from '../../format/address-holdings'

type PaymentAddressesScreenProps = {
  addresses: ListedPaymentAddress[] // every payment address up to the newest, in order
  shown: number | null // the index of the one Receive shows
  fresh: number | null
  limit: number | undefined
  utxos: readonly SnapshotUtxo[] | undefined // the wallet's coins, once a sync has read them
  onShow: (entry: ListedPaymentAddress) => void
  onBack: () => void
}

// The wallet's payment addresses, behind the opener of Receive's Bitcoin tab, in the order they were
// given out, as the protected ones are listed: each says whether it has been used and what it holds
// now, and the newest is marked as the fresh one, for the next payment, until something pays it. A
// press on a row shows that address on Receive, and the mark at its end copies it: neither changes
// anything in the wallet.
export function PaymentAddressesScreen({
  addresses,
  shown,
  fresh,
  limit,
  utxos,
  onShow,
  onBack,
}: PaymentAddressesScreenProps) {
  const rows = useRef(new Map<number, HTMLButtonElement | null>())
  const holdings = useMemo(() => coinsByAddress(utxos), [utxos])

  // The row of the address Receive shows may be far down the list, so it is scrolled to, and the
  // keyboard starts from it.
  useEffect(() => {
    const index = shown ?? addresses.at(-1)?.index
    if (index !== undefined) rows.current.get(index)?.focus()
  }, [])

  return (
    <Screen title="Bitcoin addresses" walletHeader="full" showCopyAddress={false} onBack={onBack}>
      <p class="text-sm text-content-muted">{usedAddressesNote}</p>
      <ul class={`flex flex-col p-1.5 ${groupClass}`}>
        {addresses.map((entry) => {
          const isShown = entry.index === shown

          return (
            <li key={entry.index} class={isShown ? undefined : deferredRowClass}>
              <AddressRow
                entry={entry}
                shown={isShown}
                fresh={entry.index === fresh && !entry.used && !entry.unavailable}
                available={!entry.unavailable && (limit === undefined || entry.index <= limit)}
                holdings={holdings}
                button={(element) => {
                  if (element) rows.current.set(entry.index, element)
                  else rows.current.delete(entry.index)
                }}
                onShow={() => onShow(entry)}
              />
            </li>
          )
        })}
      </ul>
    </Screen>
  )
}

// Each state's dot, in the colour of what it says, as a part of Home's balance has one: bitcoin on
// the address, the caution Receive gives of a used one, and nothing yet.
const stateDots: Record<PaymentAddressState, string> = {
  holding: 'bg-bitcoin',
  used: 'bg-warning',
  unused: 'bg-content-faint',
}

// A used address's note takes its dot's colour too, so no glance reads Used as Unused.
const stateNotes: Record<PaymentAddressState, string> = {
  holding: 'text-content-muted',
  used: 'text-warning',
  unused: 'text-content-muted',
}

type AddressRowProps = {
  entry: ListedPaymentAddress
  shown: boolean
  available: boolean
  fresh: boolean // the newest one, which nothing has paid: the one for the next payment
  holdings: ReadonlyMap<string, AddressCoins>
  button: (element: HTMLButtonElement | null) => void
  onShow: () => void
}

// The row Receive shows is raised, as on the page of protected addresses, and the fresh one
// carries a badge where the primary one does there. Its copy mark stands where a protected
// address's menu does, and is named by the address's place.
function AddressRow({ entry, shown, fresh, available, holdings, button, onShow }: AddressRowProps) {
  const { state, note, value } = describePaymentAddress(holdings, entry)

  return (
    <div class={`${listRowClass(shown)} h-14`}>
      <button
        type="button"
        ref={button}
        onClick={onShow}
        aria-current={shown ? 'true' : undefined}
        data-testid="payment-address-row"
        class={listRowButtonClass}
      >
        <span class="min-w-4 shrink-0 text-center text-xs text-content-muted tabular-nums">
          <span class="sr-only">Address </span>
          {entry.index + 1}
        </span>
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex min-w-0 items-center gap-2">
            <span class="truncate font-mono text-[13px]" title={entry.address}>
              {shortenAddress(entry.address)}
            </span>
            {fresh && <Badge tone="accent">Fresh</Badge>}
          </span>
          <span class={`flex min-w-0 items-center gap-1.5 text-xs ${stateNotes[state]}`}>
            <span
              class={`size-1.5 shrink-0 rounded-full ${stateDots[state]}`}
              aria-hidden="true"
              data-testid="payment-address-state"
            />
            <span class="truncate">{payoutAddressLabel(entry) ?? note}</span>
          </span>
        </span>
        {value !== null && <CoinAmount sats={value} />}
        {shown && <span class="sr-only">Shown on Receive</span>}
      </button>
      {available && (
        <span class="flex shrink-0 items-center px-1.5">
          <CopyIconButton value={entry.address} label={`Copy address ${entry.index + 1}`} />
        </span>
      )}
    </div>
  )
}
