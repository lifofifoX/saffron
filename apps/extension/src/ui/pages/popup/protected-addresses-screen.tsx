import { protectedWindowFullMessage } from '@saffron/core'
import { Badge, Button, CheckIcon, CopyIconButton, groupClass, TrashIcon } from '@saffron/ui'
import { useEffect, useMemo, useRef } from 'preact/hooks'
import type { ListedOrdinalsAddress, SnapshotUtxo } from '../../../shared/wallet-types'
import { deferredRowClass, listRowButtonClass, listRowClass } from '../../components/list-classes'
import { Menu, type MenuItem } from '../../components/menu'
import { Screen } from '../../components/screen'
import { shortenAddress } from '../../format/address'
import { coinsByAddress, describeAddressHoldings } from '../../format/address-holdings'

type ProtectedAddressesScreenProps = {
  addresses: ListedOrdinalsAddress[] // every protected address, in order
  shown: number // the index of the one Receive shows
  primary: number // the index of the one the wallet uses
  utxos: readonly SnapshotUtxo[] | undefined // the wallet's coins, once a sync has read them
  adding: boolean
  waiting: boolean // a change is on its way, so another press would do nothing
  problem: string | null
  onShow: (index: number) => void
  onMakePrimary: (index: number) => void
  onRemove: (index: number) => void
  onAdd: () => void
  onBack: () => void
}

// What the primary address is for, said once over the list.
export const primaryNote = 'The primary is shared with connected sites.'

// The wallet's protected addresses, behind Receive's opener. A press on a row shows that address on
// Receive, and the mark at its end copies it, which change nothing: the wallet uses the primary one
// until a row's menu makes another the primary.
export function ProtectedAddressesScreen({
  addresses,
  shown,
  primary,
  utxos,
  adding,
  waiting,
  problem,
  onShow,
  onMakePrimary,
  onRemove,
  onAdd,
  onBack,
}: ProtectedAddressesScreenProps) {
  const rows = useRef(new Map<number, HTMLButtonElement | null>())
  const holdings = useMemo(() => (utxos ? coinsByAddress(utxos) : undefined), [utxos])
  // The address a Remove is taking away, and the one listed before it.
  const leaving = useRef<{ index: number; before: number } | null>(null)

  // The row of the address Receive shows may be far down the list, so it is scrolled to, and the
  // keyboard starts from it.
  useEffect(() => {
    rows.current.get(shown)?.focus()
  }, [])

  // A removed row takes its menu's button with it, so the keyboard's focus moves to the row before.
  useEffect(() => {
    const left = leaving.current

    if (!left || addresses.some(({ index }) => index === left.index)) return

    leaving.current = null
    rows.current.get(left.before)?.focus()
  }, [addresses])

  function remove(position: number) {
    const entry = addresses[position]
    const before = addresses[position - 1]

    if (!entry || !before) return

    leaving.current = { index: entry.index, before: before.index }
    onRemove(entry.index)
  }

  return (
    <Screen
      title="Protected addresses"
      walletHeader="full"
      showCopyAddress={false}
      onBack={onBack}
      error={problem}
      footer={
        <Button
          fullWidth
          variant="secondary"
          loading={adding}
          aria-disabled={waiting}
          onClick={onAdd}
        >
          New address
        </Button>
      }
    >
      <p class="text-sm text-content-muted">{primaryNote}</p>
      <ul class={`flex flex-col p-1.5 ${groupClass}`}>
        {addresses.map((entry, position) => (
          <li key={entry.index} class={entry.index === shown ? undefined : deferredRowClass}>
            <AddressRow
              entry={entry}
              place={position + 1}
              shown={entry.index === shown}
              primary={entry.index === primary}
              holdings={holdings && describeAddressHoldings(holdings, entry.address)}
              button={(element) => {
                if (element) rows.current.set(entry.index, element)
                else rows.current.delete(entry.index)
              }}
              onShow={() => onShow(entry.index)}
              onMakePrimary={() => onMakePrimary(entry.index)}
              onRemove={() => remove(position)}
            />
          </li>
        ))}
      </ul>
    </Screen>
  )
}

type AddressRowProps = {
  entry: ListedOrdinalsAddress
  place: number // where it stands in the list, from 1
  shown: boolean
  primary: boolean
  holdings: string | undefined
  button: (element: HTMLButtonElement | null) => void
  onShow: () => void
  onMakePrimary: () => void
  onRemove: () => void
}

// The row Receive shows is raised, as the active wallet's is in Wallets. An option that can't be
// picked says why: the first address is the wallet's own, and a scan finds a used one again.
function AddressRow({
  entry,
  place,
  shown,
  primary,
  holdings,
  button,
  onShow,
  onMakePrimary,
  onRemove,
}: AddressRowProps) {
  const kept = place === 1 ? 'The first address stays' : 'Already used'
  const menu: MenuItem[] = [
    {
      label: 'Make primary',
      icon: <CheckIcon size={14} />,
      onSelect: onMakePrimary,
      ...(primary && { unavailable: 'Already the primary' }),
      ...(entry.unavailable && { unavailable: protectedWindowFullMessage }),
    },
    {
      label: 'Remove',
      icon: <TrashIcon size={14} />,
      onSelect: onRemove,
      ...(!entry.removable && { unavailable: kept }),
    },
  ]

  return (
    <div class={`${listRowClass(shown)} h-14`}>
      <button
        type="button"
        ref={button}
        disabled={entry.unavailable}
        title={entry.unavailable ? protectedWindowFullMessage : undefined}
        onClick={onShow}
        aria-current={shown ? 'true' : undefined}
        data-testid="protected-address-row"
        class={listRowButtonClass}
      >
        <span class="min-w-4 shrink-0 text-center text-xs text-content-muted tabular-nums">
          <span class="sr-only">Address </span>
          {place}
        </span>
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex min-w-0 items-center gap-2">
            <span class="truncate font-mono text-[13px]" title={entry.address}>
              {shortenAddress(entry.address)}
            </span>
            {primary && <Badge tone="accent">Primary</Badge>}
          </span>
          {holdings && <span class="truncate text-xs text-content-muted">{holdings}</span>}
        </span>
        {shown && <span class="sr-only">Shown on Receive</span>}
      </button>
      {!entry.unavailable && (
        <CopyIconButton value={entry.address} label={`Copy address ${place}`} />
      )}
      <Menu label={`Options for address ${place}`} items={menu} />
    </div>
  )
}
