import { groupClass } from '@saffron/ui'
import { listRowButtonClass, listRowClass } from '../../../components/list-classes'
import { shortenAddress } from '../../../format/address'
import { addressBook } from '../../../stores/app'

export function ContactPickList({
  kind,
  query,
  onPick,
}: {
  kind: 'bitcoin' | 'inscription'
  query: string
  onPick: (address: string) => void
}) {
  const needle = query.trim().toLowerCase()
  const matches = addressBook.value.flatMap((entry) => {
    const address = kind === 'bitcoin' ? entry.bitcoinAddress : entry.ordinalsAddress
    if (
      !address ||
      !(entry.name.toLowerCase().includes(needle) || address.toLowerCase().includes(needle))
    )
      return []
    return [{ entry, address }]
  })

  if (!matches.length) {
    return (
      <p class="text-sm text-content-muted">
        {needle
          ? 'No matching contacts.'
          : kind === 'bitcoin'
            ? 'No contacts with a Bitcoin address.'
            : 'No contacts with a protected address.'}
      </p>
    )
  }
  return (
    <ul aria-label="Address book" class={`flex flex-col divide-y divide-line p-1 ${groupClass}`}>
      {matches.map(({ entry, address }) => (
        <li key={entry.id} class={listRowClass(false)}>
          <button
            type="button"
            class={`${listRowButtonClass} min-h-11 flex-wrap justify-between`}
            onClick={() => onPick(address)}
          >
            <span class="min-w-0 truncate text-sm font-medium">{entry.name}</span>
            <span class="font-mono text-xs text-content-muted" title={address}>
              {shortenAddress(address)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
