import { Badge, CopyIconButton, groupClass } from '@saffron/ui'
import type { RefObject } from 'preact'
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

type PaymentAddressListProps = {
  addresses: ListedPaymentAddress[] // every payment address up to the newest, in order
  shown: number | null // the index of the one Receive shows
  fresh: number | null
  limit: number | undefined
  utxos: readonly SnapshotUtxo[] | undefined // the wallet's coins, once a sync has read them
  onShow: (entry: ListedPaymentAddress) => void
}

export function PaymentAddressesScreen({
  onBack,
  ...list
}: PaymentAddressListProps & { onBack: () => void }) {
  return (
    <Screen title="Bitcoin addresses" walletHeader="full" showCopyAddress={false} onBack={onBack}>
      <PaymentAddressList {...list} />
    </Screen>
  )
}

export function PaymentAddressList({
  addresses,
  shown,
  fresh,
  limit,
  utxos,
  onShow,
}: PaymentAddressListProps) {
  const shownRow = useRef<HTMLButtonElement>(null)
  const holdings = useMemo(() => coinsByAddress(utxos), [utxos])

  // Opening the list from an address focuses its row. The inline list has no selection.
  useEffect(() => {
    shownRow.current?.focus()
  }, [])

  function canCopy(entry: ListedPaymentAddress): boolean {
    return !entry.unavailable && (limit === undefined || entry.index <= limit)
  }

  const note = addresses.some(canCopy)
    ? shown !== null && usedAddressesNote
    : 'No Bitcoin address is available. Sync after a payment confirms.'

  return (
    <>
      {note && <p class="text-sm text-content-muted">{note}</p>}
      {addresses.length > 0 && (
        <ul class={`flex flex-col p-1.5 ${groupClass}`}>
          {addresses.map((entry) => {
            const isShown = entry.index === shown

            return (
              <li key={entry.index} class={isShown ? undefined : deferredRowClass}>
                <AddressRow
                  entry={entry}
                  shown={isShown}
                  fresh={entry.index === fresh && !entry.used && !entry.unavailable}
                  available={canCopy(entry)}
                  holdings={holdings}
                  button={isShown ? shownRow : null}
                  onShow={() => onShow(entry)}
                />
              </li>
            )
          })}
        </ul>
      )}
    </>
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
  button: RefObject<HTMLButtonElement | null> | null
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
