import { isLookalike, networks, parseAddress } from '@saffron/core'
import {
  addressBookFullMessage,
  contactAddressRequiredMessage,
  duplicateContactAddressMessage,
  localContactMessage,
  lookalikeContactCheckMessage,
  maximumAddressBookEntries,
  normalizeContactName,
  ownWalletAddressMessage,
} from '../../shared/address-book'
import type {
  AddressBookCheck,
  AddressBookEntry,
  AddressBookSave,
  PortalRecipientWarning,
  WalletNetwork,
} from '../../shared/wallet-types'
import { loadWalletState, updateWalletState } from '../state/state-store'
import { addressBookFor, type WalletState } from '../state/wallet-state'
import { contactRecipient, needsRecipientCheck } from './recipient-check'
import { type WalletLookup, walletLookupsFor } from './recipient-wallets'
import { loadSettings } from './settings'

export const unknownContactMessage = 'This contact is no longer in your address book.'

// Checks one address before saving a contact: rejects own Saffron wallets and duplicates, and
// flags lookalikes of any own wallet or existing contact.
export async function checkAddressBookAddress(
  address: string,
  excludeContactId: string | null = null,
): Promise<AddressBookCheck> {
  const [{ network }, state] = await Promise.all([loadSettings(), loadWalletState()])
  const canonical = parseAddress(address, networks[network]).address

  const lookups = await walletLookupsFor(state, network)
  const contacts = addressBookFor(state, network)

  return inspectAddress(canonical, excludeContactId, lookups, contacts)
}

export async function saveContact(input: AddressBookSave): Promise<AddressBookEntry> {
  const { network } = await loadSettings()
  const name = normalizeContactName(input.name)
  const bitcoinAddress = normalizedAddress(input.bitcoinAddress, network)
  const ordinalsAddress = normalizedAddress(input.ordinalsAddress, network)

  if (!bitcoinAddress && !ordinalsAddress) throw new Error(contactAddressRequiredMessage)

  const excludeId = input.id ?? null
  const initialState = await loadWalletState()
  const lookups = await walletLookupsFor(initialState, network)

  return updateWalletState((state) => {
    const contacts = addressBookFor(state, network)
    const existing = excludeId ? contacts.find((entry) => entry.id === excludeId) : undefined

    if (excludeId && !existing) throw new Error(unknownContactMessage)
    if (!existing && contacts.length >= maximumAddressBookEntries) {
      throw new Error(addressBookFullMessage)
    }

    const checks = [bitcoinAddress, ordinalsAddress]
      .filter((address): address is string => address !== null)
      .map((address) => inspectAddress(address, excludeId, lookups, contacts))

    for (const check of checks) {
      if (check.kind === 'own-wallet') throw new Error(ownWalletAddressMessage(check.walletName))
      if (check.kind === 'duplicate') {
        throw new Error(duplicateContactAddressMessage(check.contactName))
      }
    }

    if (checks.some((check) => check.kind === 'lookalike') && !input.lookalikeChecked) {
      throw new Error(lookalikeContactCheckMessage)
    }

    const saved: AddressBookEntry = existing
      ? { ...existing, name, bitcoinAddress, ordinalsAddress }
      : {
          id: crypto.randomUUID(),
          name,
          bitcoinAddress,
          ordinalsAddress,
          createdAt: Date.now(),
        }
    const nextEntries = existing
      ? contacts.map((entry) => (entry.id === existing.id ? saved : entry))
      : [...contacts, saved]

    return {
      state: withAddressBook(state, network, nextEntries),
      result: saved,
    }
  })
}

export async function removeContact(id: string): Promise<void> {
  const { network } = await loadSettings()

  await updateWalletState((state) => {
    const contacts = addressBookFor(state, network)
    const nextEntries = contacts.filter((entry) => entry.id !== id)

    if (nextEntries.length === contacts.length) throw new Error(unknownContactMessage)

    return {
      state: withAddressBook(state, network, nextEntries),
      result: undefined,
    }
  })
}

function normalizedAddress(value: string | null, network: WalletNetwork): string | null {
  const trimmed = value?.trim() ?? ''

  if (!trimmed) return null

  return parseAddress(trimmed, networks[network]).address
}

// Importing a wallet can turn an existing contact into a local address with a different lane.
export async function requireExternalContacts(
  addresses: ReadonlySet<string>,
  state: WalletState,
  network: WalletNetwork,
): Promise<void> {
  if (!addresses.size) return
  const lookups = await walletLookupsFor(state, network)
  for (const address of addresses) {
    if (contactOwner(address, lookups)) throw new Error(localContactMessage)
  }
}

// A portal can edit the draft. Check its proposed recipients again on the rebuilt transaction.
export async function portalContactWarnings(
  payments: readonly Pick<PortalRecipientWarning, 'recipient' | 'kind'>[],
  state: WalletState,
  network: WalletNetwork,
): Promise<PortalRecipientWarning[]> {
  const contacts = addressBookFor(state, network)
  if (!contacts.length) return []

  const exact = new Set<string>()
  const warnings: PortalRecipientWarning[] = []
  for (const { recipient, kind } of payments) {
    const address = parseAddress(recipient, networks[network]).address
    const match = contactRecipient(address, contacts, exact)
    if (!match) continue
    if (needsRecipientCheck(match.check, kind, null)) warnings.push({ ...match, recipient, kind })
  }
  await requireExternalContacts(exact, state, network)
  return warnings
}

function contactOwner(address: string, lookups: readonly WalletLookup[]) {
  return lookups.find((lookup) => lookup.ownAddress(address) !== null)
}

function inspectAddress(
  address: string,
  excludeContactId: string | null,
  lookups: readonly WalletLookup[],
  contacts: readonly AddressBookEntry[],
): AddressBookCheck {
  const ownWallet = contactOwner(address, lookups)

  if (ownWallet) return { kind: 'own-wallet', walletName: ownWallet.walletName }

  const duplicate = contacts.find(
    (entry) =>
      entry.id !== excludeContactId &&
      (entry.bitcoinAddress === address || entry.ordinalsAddress === address),
  )

  if (duplicate) return { kind: 'duplicate', contactName: duplicate.name }

  for (const lookup of lookups) {
    const similar = lookup.knownAddresses().find((known) => isLookalike(address, known))

    if (similar) {
      return {
        kind: 'lookalike',
        similar,
        similarLabel: lookup.walletName,
        similarIsOwn: true,
      }
    }
  }

  for (const contact of contacts) {
    const candidate = [contact.bitcoinAddress, contact.ordinalsAddress].find(
      (known): known is string => known !== null && isLookalike(address, known),
    )

    if (candidate) {
      return {
        kind: 'lookalike',
        similar: candidate,
        similarLabel: contact.name,
        similarIsOwn: false,
      }
    }
  }

  return { kind: 'ok' }
}

function withAddressBook(
  state: WalletState,
  network: WalletNetwork,
  entries: AddressBookEntry[],
): WalletState {
  return {
    ...state,
    addressBook: {
      ...state.addressBook,
      [network]: entries,
    },
  }
}
