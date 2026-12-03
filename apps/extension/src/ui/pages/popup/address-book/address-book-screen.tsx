import {
  Badge,
  BitcoinIcon,
  Button,
  fieldClasses,
  groupClass,
  Notice,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  ShieldIcon,
  TrashIcon,
} from '@saffron/ui'
import { useMemo, useState } from 'preact/hooks'
import type { AddressBookEntry } from '../../../../shared/wallet-types'
import { ConfirmSheet } from '../../../components/confirm-sheet'
import { listRowButtonClass, listRowClass } from '../../../components/list-classes'
import { Menu, type MenuItem } from '../../../components/menu'
import { Screen } from '../../../components/screen'
import { shortenAddress } from '../../../format/address'
import { addressBook, errorMessage, perform, refreshAppState } from '../../../stores/app'
import { type ContactDraft, contactDraftFor } from '../../../stores/contact-draft'
import { currentScreen, replaceScreen } from '../../../stores/navigation'
import { ContactFormScreen } from './contact-form-screen'

export function AddressBookScreen() {
  const contacts = addressBook.value
  const [query, setQuery] = useState('')
  const page = currentScreen.value
  const editing = page.name === 'address-book' ? page.contactDraft : undefined
  const [removing, setRemoving] = useState<AddressBookEntry | null>(null)
  const [error, setError] = useState<string | null>(null)

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()

    if (!needle) return contacts

    return contacts.filter(
      (entry) =>
        entry.name.toLowerCase().includes(needle) ||
        (entry.bitcoinAddress?.toLowerCase().includes(needle) ?? false) ||
        (entry.ordinalsAddress?.toLowerCase().includes(needle) ?? false),
    )
  }, [contacts, query])

  async function remove(contact: AddressBookEntry) {
    setRemoving(null)
    setError(null)

    try {
      await perform('addressBook.remove', { id: contact.id })
      await refreshAppState()
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  function setEditing(draft: ContactDraft | null) {
    if (currentScreen.value !== page) return

    replaceScreen(draft ? { name: 'address-book', contactDraft: draft } : { name: 'address-book' })
  }

  if (editing) {
    return (
      <ContactFormScreen
        draft={editing}
        onChange={setEditing}
        onSaved={() => setEditing(null)}
        onBack={() => setEditing(null)}
      />
    )
  }

  return (
    <Screen
      title="Address book"
      error={error}
      footer={
        <Button fullWidth onClick={() => setEditing(contactDraftFor(null))}>
          <PlusIcon size={16} />
          Add contact
        </Button>
      }
    >
      {contacts.length > 0 && (
        <div class="relative flex shrink-0 items-center">
          <span class="pointer-events-none absolute left-3 text-content-faint" aria-hidden="true">
            <SearchIcon size={15} />
          </span>
          <input
            type="text"
            aria-label="Filter contacts"
            value={query}
            placeholder="Filter by name or address"
            onInput={(event) => setQuery(event.currentTarget.value)}
            class={`h-9 w-full pr-3 pl-9 text-sm text-content placeholder:text-content-muted ${fieldClasses(false)}`}
          />
        </div>
      )}

      {contacts.length === 0 ? (
        <p class="text-sm text-content-muted">
          Save Bitcoin and protected addresses you send to often. Your address book stays encrypted
          in your vault.
        </p>
      ) : filtered.length === 0 ? (
        <Notice tone="info">No saved contacts match &ldquo;{query.trim()}&rdquo;.</Notice>
      ) : (
        <ul
          aria-label="Saved contacts"
          class={`flex flex-col divide-y divide-line p-1 ${groupClass}`}
        >
          {filtered.map((entry) => (
            <li key={entry.id} class="py-0.5">
              <ContactRow
                entry={entry}
                onEdit={() => setEditing(contactDraftFor(entry))}
                onRemove={() => setRemoving(entry)}
              />
            </li>
          ))}
        </ul>
      )}

      <ConfirmSheet
        open={removing !== null}
        title={`Remove ${removing?.name ?? 'contact'}?`}
        confirmLabel="Remove"
        onConfirm={() => removing && remove(removing)}
        onClose={() => setRemoving(null)}
      >
        This removes the contact from your address book. Past transactions stay in Activity.
      </ConfirmSheet>
    </Screen>
  )
}

type ContactRowProps = {
  entry: AddressBookEntry
  onEdit: () => void
  onRemove: () => void
}

function ContactRow({ entry, onEdit, onRemove }: ContactRowProps) {
  const menu: MenuItem[] = [
    {
      label: 'Edit',
      icon: <PencilIcon size={14} />,
      onSelect: onEdit,
    },
    {
      label: 'Remove',
      icon: <TrashIcon size={14} />,
      danger: true,
      onSelect: onRemove,
    },
  ]

  return (
    <div class={`${listRowClass(false)} min-h-14`}>
      <button type="button" onClick={onEdit} class={`${listRowButtonClass} py-1.5`}>
        <span class="flex min-w-0 flex-1 flex-col gap-1">
          <span class="flex min-w-0 items-center gap-1.5">
            <span class="truncate text-sm font-medium">{entry.name}</span>
            {entry.bitcoinAddress && (
              <Badge tone="neutral" title="Bitcoin address">
                <span class="inline-flex items-center gap-0.5 text-bitcoin">
                  <BitcoinIcon size={11} />
                </span>
              </Badge>
            )}
            {entry.ordinalsAddress && (
              <Badge tone="neutral" title="Protected address">
                <span class="inline-flex items-center gap-0.5 text-ordinals">
                  <ShieldIcon size={11} />
                </span>
              </Badge>
            )}
          </span>
          {entry.bitcoinAddress && (
            <span class="flex items-center gap-1.5 text-xs text-content-muted">
              <span class="size-1.5 shrink-0 rounded-full bg-bitcoin" aria-hidden="true" />
              <span class="truncate font-mono" title={entry.bitcoinAddress}>
                {shortenAddress(entry.bitcoinAddress)}
              </span>
            </span>
          )}
          {entry.ordinalsAddress && (
            <span class="flex items-center gap-1.5 text-xs text-content-muted">
              <span class="size-1.5 shrink-0 rounded-full bg-ordinals" aria-hidden="true" />
              <span class="truncate font-mono" title={entry.ordinalsAddress}>
                {shortenAddress(entry.ordinalsAddress)}
              </span>
            </span>
          )}
        </span>
      </button>
      <Menu label={`Options for ${entry.name}`} items={menu} />
    </div>
  )
}
