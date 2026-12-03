import type { AddressBookEntry } from '../../shared/wallet-types'

// A contact can take two trips to the clipboard. Keep its fields on the screen that opened it.
export type ContactDraft = {
  id: string | null
  name: string
  bitcoinAddress: string
  ordinalsAddress: string
}

export function contactDraftFor(entry: AddressBookEntry | null): ContactDraft {
  return {
    id: entry?.id ?? null,
    name: entry?.name ?? '',
    bitcoinAddress: entry?.bitcoinAddress ?? '',
    ordinalsAddress: entry?.ordinalsAddress ?? '',
  }
}
