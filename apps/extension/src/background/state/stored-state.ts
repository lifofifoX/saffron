import { buildNetworks } from '@saffron/chain'
import {
  addressOrNull,
  fingerprintPattern,
  gapLimit,
  isCount,
  lastScannedIndex,
  networks,
  singleAddressScriptTypes,
} from '@saffron/core'
import { isKeyName } from '@saffron/miniscript'
import { isInviteLink } from '../../config/portal'
import { isValidContactName } from '../../shared/address-book'
import type { AddressBookEntry, WalletNetwork } from '../../shared/wallet-types'
import { chainAddresses } from '../services/wallet-addresses'
import { storedUsedIndexes, withReservedReceiveIndexes } from './address-indexes'
import {
  type AccountState,
  accountStateKey,
  emptyAccountState,
  type WalletRecord,
  type WalletSecret,
  type WalletState,
} from './wallet-state'

type Fields = Record<string, unknown>
type StoredAccount = AccountState & { listings?: unknown; cosigned?: unknown }

export const newerStateMessage =
  'This wallet data was saved by a newer version of Saffron. Update Saffron to open it.'
export const damagedStateMessage = 'The stored wallet data is damaged.'

const scriptTypes = new Set<unknown>(singleAddressScriptTypes)
const walletNetworks = new Set<unknown>(buildNetworks)
const coinTypes = new Set(['0', '1'])

// An older Saffron must not rewrite data a newer one saved, so neither is read past its version.
export function parseWalletState(value: unknown): WalletState {
  if (isFields(value) && typeof value.version === 'number' && value.version > 3) {
    throw new Error(newerStateMessage)
  }

  const current = upgraded(value)

  if (!hasWalletStateFields(current)) throw new Error(damagedStateMessage)

  return {
    ...current,
    wallets: current.wallets.map(withBuildInviteLink),
    accountStates: withoutSigningRecords(current.accountStates, current.wallets),
    addressBook: readAddressBook(current.addressBook),
  }
}

// Early wallets kept some receive addresses reserved only in their signed listings.
function withoutSigningRecords(
  accounts: Record<string, StoredAccount>,
  wallets: WalletRecord[],
): WalletState['accountStates'] {
  const owners = wallets.flatMap((wallet) =>
    buildNetworks.map((network) => ({ key: accountStateKey(wallet.id, network), wallet, network })),
  )
  return Object.fromEntries(
    Object.entries(accounts).map(([key, { listings, cosigned: _cosigned, ...kept }]) => {
      if (!Array.isArray(listings) || listings.length === 0) return [key, kept]

      const owner = owners.find((entry) => entry.key === key)
      const addresses = owner && chainAddresses(owner.wallet, networks[owner.network])
      if (!addresses) return [key, kept]

      const account = { ...emptyAccountState(), ...kept }
      const payouts = new Set(
        listings.flatMap((listing: unknown) =>
          isFields(listing) && typeof listing.address === 'string' ? [listing.address] : [],
        ),
      )
      const used = storedUsedIndexes(account)
      const last = lastScannedIndex(used.receive, gapLimit, used.handedOutReceive)
      const indexes: number[] = []
      for (let index = 0; index <= last && payouts.size > 0; index += 1) {
        if (payouts.delete(addresses.payment('receive', index).address)) indexes.push(index)
      }
      if (indexes.length) {
        kept.reservedReceiveIndexes = withReservedReceiveIndexes(
          account,
          indexes,
        ).reservedReceiveIndexes
      }
      return [key, kept]
    }),
  )
}

// Version 1 kept a miniscript wallet's invite link as portalLink, and version 2 had no address
// book. The next write saves version 3.
function upgraded(value: unknown): unknown {
  if (!isFields(value)) return value

  const withLinks =
    value.version === 1 && Array.isArray(value.wallets)
      ? { ...value, version: 2, wallets: value.wallets.map(withInviteLink) }
      : value

  if (withLinks.version !== 2) return withLinks

  return { ...withLinks, version: 3, addressBook: {} }
}

function withInviteLink(wallet: unknown): unknown {
  if (!isFields(wallet) || !('portalLink' in wallet)) return wallet

  const { portalLink, ...others } = wallet

  return { ...others, inviteLink: portalLink }
}

// An invite link only another build would keep, such as one at the local portal in a release
// build, reads as none: the wallet is at no portal, and the default one sets it up. The next write
// saves it so.
function withBuildInviteLink(wallet: WalletRecord): WalletRecord {
  if (wallet.kind !== 'miniscript' || !wallet.inviteLink || isInviteLink(wallet.inviteLink)) {
    return wallet
  }

  return { ...wallet, inviteLink: null }
}

export function parseWalletSecret(value: unknown): WalletSecret {
  if (!isWalletSecret(value)) throw new Error(damagedStateMessage)

  return value
}

function hasWalletStateFields(
  value: unknown,
): value is Omit<WalletState, 'addressBook'> & { addressBook: unknown } {
  if (!isFields(value) || value.version !== 3) return false
  if (!Array.isArray(value.wallets) || !value.wallets.every(isWalletRecord)) return false
  if (value.activeWalletId !== null && typeof value.activeWalletId !== 'string') return false

  const ids = new Set(value.wallets.map((wallet) => wallet.id))

  return (
    ids.size === value.wallets.length &&
    isFields(value.accountStates) &&
    Object.values(value.accountStates).every(isAccountState)
  )
}

function readAddressBook(value: unknown): WalletState['addressBook'] {
  if (!isFields(value)) throw new Error(damagedStateMessage)

  const book: WalletState['addressBook'] = {}

  for (const [network, rows] of Object.entries(value)) {
    if (!isWalletNetwork(network) || !Array.isArray(rows)) throw new Error(damagedStateMessage)

    const entries = rows.map((row: unknown) => readContact(row, network))

    if (new Set(entries.map((entry) => entry.id)).size !== entries.length) {
      throw new Error(damagedStateMessage)
    }

    book[network] = entries
  }

  return book
}

function isWalletNetwork(value: unknown): value is WalletNetwork {
  return walletNetworks.has(value)
}

function readContact(value: unknown, network: WalletNetwork): AddressBookEntry {
  if (!isFields(value) || typeof value.name !== 'string') throw new Error(damagedStateMessage)

  // An early version 3 accepted Arabic Letter Mark. Keep the contact readable when reopening it.
  const name = value.name.replaceAll('\u061c', '\ufffd')
  const { id, createdAt } = value

  if (typeof id !== 'string' || !id || !isValidContactName(name) || !isCount(createdAt)) {
    throw new Error(damagedStateMessage)
  }

  const bitcoinAddress = readContactAddress(value.bitcoinAddress, network)
  const ordinalsAddress = readContactAddress(value.ordinalsAddress, network)

  if (!bitcoinAddress && !ordinalsAddress) throw new Error(damagedStateMessage)

  return { ...value, id, name, bitcoinAddress, ordinalsAddress, createdAt }
}

function readContactAddress(value: unknown, network: WalletNetwork): string | null {
  if (value === null) return null

  const parsed = typeof value === 'string' && addressOrNull(value, networks[network])

  if (!parsed) throw new Error(damagedStateMessage)

  return parsed.address
}

function isWalletRecord(value: unknown): value is WalletRecord {
  if (!isFields(value) || typeof value.id !== 'string' || typeof value.name !== 'string') {
    return false
  }

  switch (value.kind) {
    case 'mnemonic':
      return (
        (value.fingerprint === undefined ||
          (typeof value.fingerprint === 'string' && fingerprintPattern.test(value.fingerprint))) &&
        isFields(value.accounts) &&
        Object.entries(value.accounts).every(
          ([coinType, keys]) => coinTypes.has(coinType) && isAccountKeys(keys),
        ) &&
        (value.nextMiniscriptAccount === undefined || isCount(value.nextMiniscriptAccount))
      )
    case 'private-key':
      return typeof value.publicKey === 'string' && scriptTypes.has(value.scriptType)
    case 'miniscript':
      return (
        typeof value.parentWalletId === 'string' &&
        isWalletNetwork(value.network) &&
        typeof value.descriptor === 'string' &&
        (value.keyNames === undefined ||
          (Array.isArray(value.keyNames) && value.keyNames.every(isKeyName))) &&
        Array.isArray(value.localKeys) &&
        value.localKeys.every(isCount) &&
        (value.inviteLink === undefined || value.inviteLink === null || isText(value.inviteLink)) &&
        isCount(value.createdAtHeight) &&
        isTimeOrNull(value.backupOfferedAt) &&
        isTimeOrNull(value.backupExportedAt)
      )
    case 'ledger':
      return (
        isWalletNetwork(value.network) &&
        typeof value.fingerprint === 'string' &&
        fingerprintPattern.test(value.fingerprint) &&
        isAccountKeys(value.accounts)
      )
    default:
      return false
  }
}

function isAccountKeys(value: unknown): boolean {
  return (
    isFields(value) &&
    typeof value.ordinalsExtendedPublicKey === 'string' &&
    typeof value.paymentExtendedPublicKey === 'string'
  )
}

// States stored before a field existed lack it, and take its empty value when read.
function isAccountState(value: unknown): value is Partial<AccountState> {
  if (!isFields(value)) return false

  const checks: Record<keyof AccountState, (field: unknown) => boolean> = {
    scanned: (field) => typeof field === 'boolean',
    scannedReceiveThrough: isIndexOrNone,
    issuedReceiveIndex: isIndexOrNone,
    legacyIssuedReceiveIndex: isIndexOrNone,
    skippedReceiveIndexes: (field) => Array.isArray(field) && field.every(isCount),
    shownReceiveBridgeIndexes: (field) => Array.isArray(field) && field.every(isCount),
    reservedReceiveIndex: isIndexOrNone,
    reservedReceiveIndexes: (field) => Array.isArray(field) && field.every(isCount),
    confirmedReceiveIndex: isIndexOrNone,
    confirmedOrdinalsIndex: isIndexOrNone,
    reservedChangeIndex: isIndexOrNone,
    usedReceiveIndexes: (field) => Array.isArray(field) && field.every(isCount),
    usedChangeIndexes: (field) => Array.isArray(field) && field.every(isCount),
    usedOrdinalsIndexes: (field) => Array.isArray(field) && field.every(isCount),
    addedOrdinalsIndexes: (field) => Array.isArray(field) && field.every(isCount),
    chosenOrdinalsIndex: isCount,
    lockedOutpoints: (field) => Array.isArray(field) && field.every(isText),
    coinLabels: (field) => isFields(field) && Object.values(field).every(isText),
    connectedSites: (field) => Array.isArray(field) && field.every(isText),
    sent: (field) => Array.isArray(field) && field.every(isSent),
    stalledInscriptions: (field) => Array.isArray(field) && field.every(isText),
  }

  return Object.entries(checks).every(
    ([name, check]) => value[name] === undefined || check(value[name]),
  )
}

function isSent(value: unknown): boolean {
  return (
    isFields(value) &&
    typeof value.txid === 'string' &&
    (value.change === null || isCount(value.change)) &&
    (value.paysFor === undefined || typeof value.paysFor === 'string') &&
    (value.replaced === undefined || typeof value.replaced === 'boolean') &&
    (value.feeTookAssetSats === undefined || typeof value.feeTookAssetSats === 'boolean')
  )
}

function isWalletSecret(value: unknown): value is WalletSecret {
  if (!isFields(value)) return false
  if (value.kind === 'private-key') return typeof value.privateKeyHex === 'string'

  return (
    value.kind === 'mnemonic' &&
    typeof value.mnemonic === 'string' &&
    typeof value.passphrase === 'string'
  )
}

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isText(value: unknown): boolean {
  return typeof value === 'string'
}

function isIndexOrNone(value: unknown): boolean {
  return value === -1 || isCount(value)
}

function isTimeOrNull(value: unknown): boolean {
  return value === null || isCount(value)
}
