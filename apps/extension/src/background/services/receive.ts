import { lastRecoverableIndex, networks, receiveWindowFullMessage } from '@saffron/core'
import { backupFirstMessage } from '../../shared/miniscript-backup'
import type { ListedPaymentAddress, ReceiveAnswer, WalletNetwork } from '../../shared/wallet-types'
import {
  type AccountState,
  needsBackup,
  type WalletRecord,
  type WalletState,
} from '../state/wallet-state'
import {
  listedOrdinalsAddresses,
  oneOrdinalsAddressMessage,
  onlyOrdinalsAddress,
  withAddedOrdinalsAddress,
  withChosenOrdinalsAddress,
  withoutOrdinalsAddress,
} from './ordinals-addresses'
import { loadSettings } from './settings'
import { shownPaymentIndex, updateAddresses } from './shown-address'
import { type WalletAddresses, walletAddresses } from './wallet-addresses'
import { requireActiveWallet } from './wallets'

type ActiveAddresses = { record: WalletRecord; network: WalletNetwork; addresses: WalletAddresses }

export const paidAddressMessage = 'That address has been paid since. Copy the one shown now.'
export const givenOutAddressMessage =
  'That address has been given out since. Copy the one shown now.'

export async function currentReceiveAddresses({
  listsPayments = true,
  issuePayment = true,
}: {
  listsPayments?: boolean
  issuePayment?: boolean
} = {}): Promise<ReceiveAnswer> {
  return receiveAddressesAfter(
    await activeAddresses(),
    issuePayment ? withShownAddress : (state) => state,
    listsPayments,
  )
}

// Issue from the wallet the site synced. Check its grant inside the write.
export function siteReceiveAddresses(
  wallet: ActiveAddresses,
  authorize: (state: WalletState) => void,
): Promise<ReceiveAnswer> {
  if (needsBackup(wallet.record)) throw new Error(backupFirstMessage)
  return receiveAddressesAfter(wallet, withShownAddress, false, authorize)
}

export async function newReceiveAddress(): Promise<ReceiveAnswer> {
  return receiveAddressesAfter(await activeAddresses(), withNextAddress, true)
}

// Copy only the address the header still shows for this wallet.
export async function issueReceiveAddress({
  paymentIndex,
  address,
}: {
  paymentIndex: number
  address: string
}): Promise<ReceiveAnswer> {
  const active = await activeAddresses()
  const answer = await receiveAddressesAfter(
    active,
    (state) => {
      if (state.usedReceiveIndexes.includes(paymentIndex)) throw new Error(paidAddressMessage)
      if (
        paymentIndex !== shownPaymentIndex(state) ||
        active.addresses.payment('receive', paymentIndex).address !== address
      )
        throw new Error(givenOutAddressMessage)
      if (paymentIndex > lastRecoverableIndex(state.confirmedReceiveIndex))
        throw new Error(receiveWindowFullMessage)
      return withShownAddress(state)
    },
    false,
  )
  if (answer?.payment !== address) throw new Error(givenOutAddressMessage)
  return answer
}

export function newOrdinalsAddress(): Promise<ReceiveAnswer> {
  return ordinalsAddressesAfter(withAddedOrdinalsAddress)
}

export function chooseOrdinalsAddress({ index }: { index: number }): Promise<ReceiveAnswer> {
  return ordinalsAddressesAfter((accountState) => withChosenOrdinalsAddress(accountState, index))
}

export function removeOrdinalsAddress({ index }: { index: number }): Promise<ReceiveAnswer> {
  return ordinalsAddressesAfter((accountState) => withoutOrdinalsAddress(accountState, index))
}

async function ordinalsAddressesAfter(
  change: (accountState: AccountState) => AccountState,
): Promise<ReceiveAnswer> {
  const active = await activeAddresses()

  if (!active.addresses.ordinalsChain) throw new Error(oneOrdinalsAddressMessage)

  return receiveAddressesAfter(
    active,
    (accountState) => change(withShownAddress(accountState)),
    true,
  )
}

async function activeAddresses(): Promise<ActiveAddresses> {
  const record = await requireActiveWallet()

  if (needsBackup(record)) throw new Error(backupFirstMessage)

  const { network } = await loadSettings()

  return { record, network, addresses: await walletAddresses(record, networks[network]) }
}

function withShownAddress(accountState: AccountState): AccountState {
  const shown = shownPaymentIndex(accountState)

  return accountState.issuedReceiveIndex === shown ||
    shown > lastRecoverableIndex(accountState.confirmedReceiveIndex)
    ? accountState
    : { ...accountState, issuedReceiveIndex: shown }
}

function withNextAddress(accountState: AccountState): AccountState {
  const index = shownPaymentIndex(accountState) + 1

  if (index > lastRecoverableIndex(accountState.confirmedReceiveIndex)) {
    throw new Error(receiveWindowFullMessage)
  }

  return { ...accountState, issuedReceiveIndex: index }
}

// Payment addresses come from the used indexes syncs have found, so none is given
// out before the wallet's first sync, and no ordinals address is added or chosen before it.
// A sync can find the given one used later.
async function receiveAddressesAfter(
  { record, network, addresses }: ActiveAddresses,
  change: (accountState: AccountState) => AccountState,
  listsPayments: boolean,
  authorize?: (state: WalletState) => void,
): Promise<ReceiveAnswer> {
  if (addresses.layout === 'single-address') {
    const only = onlyOrdinalsAddress(addresses)

    return {
      ...only,
      payment: only.ordinals,
      paymentIndex: 0,
      paymentAddresses: [],
    }
  }

  const accountState = await updateAddresses(record.id, network, (current, state) => {
    authorize?.(state)
    return current.scanned ? change(current) : current
  })

  if (!accountState.scanned) return null

  const shown = shownPaymentIndex(accountState)
  const limit = lastRecoverableIndex(accountState.confirmedReceiveIndex)

  return {
    ...listedOrdinalsAddresses(addresses, accountState),
    payment: shown <= limit ? addresses.payment('receive', shown).address : null,
    paymentIndex: shown,
    paymentAddresses: listsPayments ? listedPaymentAddresses(addresses, accountState, limit) : [],
  }
}

// Show what was issued, including any older addresses beyond the current recovery window.
export function listedPaymentAddresses(
  addresses: WalletAddresses,
  accountState: AccountState,
  limit = lastRecoverableIndex(accountState.confirmedReceiveIndex),
): ListedPaymentAddress[] {
  const used = new Set(accountState.usedReceiveIndexes)
  const reserved = new Set(accountState.reservedReceiveIndexes)
  const listingPayouts = new Set(accountState.listings.map(({ address }) => address))
  const last = Math.max(
    accountState.issuedReceiveIndex,
    Math.min(shownPaymentIndex(accountState), limit),
  )
  const indexes = Array.from({ length: last + 1 }, (_, index) => index)
  return [...indexes, ...[...used].filter((index) => index > last).sort((a, b) => a - b)].map(
    (index) => {
      const address = addresses.payment('receive', index).address
      const entry: ListedPaymentAddress = { index, address, used: used.has(index) }
      if (reserved.has(index) || listingPayouts.has(address)) entry.unavailable = 'payout'
      else if (index <= accountState.reservedReceiveIndex) entry.unavailable = 'legacy-reservation'
      else if (index > limit) entry.unavailable = true
      return entry
    },
  )
}
