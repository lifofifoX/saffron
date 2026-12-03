import type { AddressBookEntry, RecipientCheck } from './wallet-types'

// Rules and messages for the encrypted per-network address book.
export const maximumContactNameLength = 64
export const maximumAddressBookEntries = 200

export const contactNameRequiredMessage = 'Enter a contact name'
export const contactNameTooLongMessage = `A contact name can have at most ${maximumContactNameLength} characters`
export const contactAddressRequiredMessage = 'Enter a Bitcoin address, a protected address, or both'
export const addressBookFullMessage = `Your address book can hold at most ${maximumAddressBookEntries} contacts.`
export const lookalikeContactCheckMessage = 'Check this address, then confirm that you did.'
// Control characters and Unicode bidirectional formatting characters can spoof labels.
const disallowedNameCharacters = /[\p{Cc}\p{Bidi_Control}]/u

export const localContactMessage =
  'This saved address now belongs to one of your wallets. Check its lane in Receive and update the contact in Address book.'

export const ambiguousContactMessage =
  'More than one contact uses this address. Edit or remove the duplicate in Address book.'

export function isPrivateContactMessage(message: string): boolean {
  return message === ambiguousContactMessage || message === localContactMessage
}

// Earlier address books could save two spellings of the same Bech32 address under different names.
export function matchedContact(
  address: string,
  contacts: readonly AddressBookEntry[],
): (Extract<RecipientCheck, { kind: 'contact' }> & { contactId: string }) | 'duplicate' | null {
  const [contact, duplicate] = contacts.filter(
    (entry) => entry.bitcoinAddress === address || entry.ordinalsAddress === address,
  )

  if (duplicate) return 'duplicate'
  if (!contact) return null

  const lane =
    contact.bitcoinAddress === contact.ordinalsAddress
      ? 'both'
      : contact.bitcoinAddress === address
        ? 'bitcoin'
        : 'ordinals'

  return { kind: 'contact', contactId: contact.id, contactName: contact.name, lane }
}

export function isValidContactName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.trim().length <= maximumContactNameLength &&
    !disallowedNameCharacters.test(value)
  )
}

export function normalizeContactName(name: string): string {
  const trimmed = name.trim()

  if (!trimmed) throw new Error(contactNameRequiredMessage)
  if (trimmed.length > maximumContactNameLength) throw new Error(contactNameTooLongMessage)
  if (disallowedNameCharacters.test(name)) {
    throw new Error('Contact names cannot contain control characters')
  }

  return trimmed
}

export function ownWalletAddressMessage(walletName: string): string {
  return `This address belongs to ${walletName}, one of your wallets in Saffron.`
}

export function duplicateContactAddressMessage(contactName: string): string {
  return `This address is already saved as ${contactName}.`
}
