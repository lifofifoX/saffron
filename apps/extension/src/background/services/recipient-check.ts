import type { EsploraTransaction } from '@saffron/chain'
import { isLookalike, type OwnAddress } from '@saffron/core'
import { waitsAgain } from '@saffron/ui'
import { ambiguousContactMessage, matchedContact } from '../../shared/address-book'
import type {
  AddressBookEntry,
  RecipientCheck,
  SendPreview,
  SpendPathSummary,
} from '../../shared/wallet-types'
import { storedUsedIndexes } from '../state/address-indexes'
import type { AccountState } from '../state/wallet-state'
import { usedWalletAddresses } from './address-discovery'
import type { WalletAddresses } from './wallet-addresses'

export type RecipientSources = {
  addresses: WalletAddresses
  account: AccountState
  ownAddress: (address: string) => OwnAddress | null
  listedOrdinals: readonly number[] // the ordinals addresses the wallet lists, by index
  matchContact?: (recipient: string) => ReturnType<typeof contactRecipient>
  pastRecipients: readonly string[]
}

// Who the wallet paid in the history a sync reads: each address's newest transactions.
export function pastRecipients(
  transactions: readonly EsploraTransaction[],
  walletAddresses: ReadonlySet<string>,
): string[] {
  const isOwn = (address: string | null) => address !== null && walletAddresses.has(address)
  const paid = transactions
    .filter((transaction) => transaction.inputs.some((input) => isOwn(input.address)))
    .flatMap((transaction) =>
      transaction.outputs.flatMap((output) =>
        output.address === null || isOwn(output.address) ? [] : [output.address],
      ),
    )

  return [...new Set(paid)]
}

// The one finding Review leads with, worst first. Everything is checked against what this wallet
// already knows, with no server asked.
export function checkRecipient(recipient: string, sources: RecipientSources): RecipientCheck {
  const lane = ownLane(recipient, sources)

  if (lane) return { kind: 'own', lane }

  const contact = sources.matchContact?.(recipient)
  const own = matchedOwnAddresses(sources)
  const similar = [...sources.pastRecipients, ...own].find((known) => isLookalike(recipient, known))

  // Before sent-before: a lookalike paid once by mistake is still one.
  if (similar) return { kind: 'lookalike', similar, similarIsOwn: own.includes(similar) }
  if (contact) return contact.check
  if (sources.pastRecipients.includes(recipient)) return { kind: 'sent-before' }

  return { kind: 'first-time' }
}

// Match locally so the portal sees only the address in the draft the user approved.
export function contactRecipient(
  recipient: string,
  contacts: readonly AddressBookEntry[],
  exactRecipients: Set<string>,
): { contactId: string; check: Extract<RecipientCheck, { kind: 'contact' | 'lookalike' }> } | null {
  const exact = matchedContact(recipient, contacts)
  if (exact === 'duplicate') throw new Error(ambiguousContactMessage)
  // A lookalike can win the warning while the exact address still needs an ownership check.
  if (exact) exactRecipients.add(recipient)

  for (const contact of contacts) {
    const similar = [contact.bitcoinAddress, contact.ordinalsAddress].find(
      (known): known is string => known !== null && isLookalike(recipient, known),
    )
    if (similar) {
      return {
        contactId: contact.id,
        check: { kind: 'lookalike', similar, similarIsOwn: false, similarLabel: contact.name },
      }
    }
  }

  if (!exact) return null
  const { contactId, ...check } = exact
  return { contactId, check }
}

// Sends Review won't confirm until the user says they checked the address.
export function needsRecipientCheck(
  check: RecipientCheck,
  kind: SendPreview['kind'],
  path: SpendPathSummary | null,
): boolean {
  if (check.kind === 'lookalike') return true
  if (check.kind !== 'own' && check.kind !== 'contact') return false
  if (check.kind === 'own' && waitsAgain(true, path?.older ?? null)) return true
  if (check.lane === 'ordinals') return kind === 'bitcoin'

  return (check.lane === 'payment' || check.lane === 'bitcoin') && kind === 'inscription'
}

// The wallet's addresses a lookalike is held against: the used ones, and every ordinals address it
// lists, which Receive and a connected site show before anything pays it.
export function matchedOwnAddresses({
  addresses,
  account,
  listedOrdinals,
}: Pick<RecipientSources, 'addresses' | 'account' | 'listedOrdinals'>): string[] {
  const matched = [
    ...usedWalletAddresses(addresses, storedUsedIndexes(account)),
    ...listedOrdinals.map((index) => addresses.ordinals(index)),
  ]

  return matched.map(({ address }) => address)
}

function ownLane(
  recipient: string,
  { addresses, ownAddress }: RecipientSources,
): Extract<RecipientCheck, { kind: 'own' }>['lane'] | null {
  const own = ownAddress(recipient)

  if (!own) return null
  if (addresses.layout === 'single-address') return 'single'

  return own.role === 'ordinals' ? 'ordinals' : 'payment'
}
