import {
  lastIssuableIndex,
  lastReachableUsedIndex,
  lastRecoverableIndex,
  networks,
  unusedAddressesMessage,
} from '@saffron/core'
import { buildNetwork } from '../../config/network'
import { backupFirstMessage } from '../../shared/miniscript-backup'
import type { ListedPaymentAddress, ReceiveAnswer, WalletNetwork } from '../../shared/wallet-types'
import { firstUnpaidReceiveIndex, lastReservedReceiveIndex } from '../state/address-indexes'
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
import { shownPaymentIndex, updateAddresses } from './shown-address'
import { type WalletAddresses, walletAddresses } from './wallet-addresses'
import { requireActiveWallet } from './wallets'

type ActiveAddresses = { record: WalletRecord; network: WalletNetwork; addresses: WalletAddresses }

export const paidAddressMessage = 'That address has been paid since. Copy the one shown now.'
export const givenOutAddressMessage =
  'That address has been given out since. Copy the one shown now.'
const addressLimitMessage = 'This wallet has reached its last Bitcoin receive address.'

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
    (state, limit) => {
      if (state.usedReceiveIndexes.includes(paymentIndex)) throw new Error(paidAddressMessage)
      if (
        paymentIndex !== shownPaymentIndex(state) ||
        active.addresses.payment('receive', paymentIndex).address !== address
      )
        throw new Error(givenOutAddressMessage)
      if (paymentIndex > limit) throw new Error(addressLimitMessage)
      return withShownAddress(state, limit)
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
    (accountState, limit) => change(withShownAddress(accountState, limit)),
    true,
  )
}

async function activeAddresses(): Promise<ActiveAddresses> {
  const record = await requireActiveWallet()

  if (needsBackup(record)) throw new Error(backupFirstMessage)

  const network = buildNetwork()

  return { record, network, addresses: await walletAddresses(record, networks[network]) }
}

function withShownAddress(accountState: AccountState, limit: number): AccountState {
  const shown = shownPaymentIndex(accountState)

  return accountState.issuedReceiveIndex === shown || shown > limit
    ? accountState
    : { ...accountState, issuedReceiveIndex: shown }
}

function withNextAddress(accountState: AccountState): AccountState {
  const index = firstUnpaidReceiveIndex(accountState, shownPaymentIndex(accountState) + 1)

  if (index > lastIssuableIndex) throw new Error(addressLimitMessage)
  const localAnchor = lastReachableUsedIndex(
    accountState.usedReceiveIndexes,
    undefined,
    lastReservedReceiveIndex(accountState),
  )
  if (index > lastRecoverableIndex(localAnchor)) throw new Error(unusedAddressesMessage)

  return { ...accountState, issuedReceiveIndex: index }
}

// Payment addresses come from the used indexes syncs have found, so none is given
// out before the wallet's first sync, and no ordinals address is added or chosen before it.
// A sync can find the given one used later.
async function receiveAddressesAfter(
  { record, network, addresses }: ActiveAddresses,
  change: (accountState: AccountState, limit: number) => AccountState,
  listsPayments: boolean,
  authorizeSite?: (state: WalletState) => void,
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

  // Sites can only request payment addresses within the confirmed recovery window.
  const limitFor = (account: AccountState) =>
    authorizeSite ? lastRecoverableIndex(account.confirmedReceiveIndex) : lastIssuableIndex
  const accountState = await updateAddresses(record.id, network, (current, state) => {
    authorizeSite?.(state)
    return current.scanned ? change(current, limitFor(current)) : current
  })

  if (!accountState.scanned) return null

  const shown = shownPaymentIndex(accountState)
  const limit = limitFor(accountState)

  return {
    ...listedOrdinalsAddresses(addresses, accountState),
    payment: shown <= limit ? addresses.payment('receive', shown).address : null,
    paymentIndex: shown,
    paymentAddresses: listsPayments ? listedPaymentAddresses(addresses, accountState) : [],
  }
}

// Keep older addresses visible in history even beyond the wallet's issuance limit.
export function listedPaymentAddresses(
  addresses: WalletAddresses,
  accountState: AccountState,
): ListedPaymentAddress[] {
  const used = new Set(accountState.usedReceiveIndexes)
  const reserved = new Set(accountState.reservedReceiveIndexes)
  const reachable = lastReachableUsedIndex(accountState.usedReceiveIndexes)
  const skipped = new Set(accountState.skippedReceiveIndexes)
  const shown = shownPaymentIndex(accountState)
  const last = Math.max(accountState.issuedReceiveIndex, Math.min(shown, lastIssuableIndex))
  const limit = lastRecoverableIndex(accountState.confirmedReceiveIndex)
  if (shown > limit && skipped.size > 0) {
    // If payouts left no fresh row that could extend the confirmed recovery window, offer the
    // furthest skipped address the seed can still recover. A payment there opens the next window.
    let bridge: number | undefined
    const anchor = Math.max(accountState.confirmedReceiveIndex, accountState.reservedReceiveIndex)
    for (let index = limit; index > anchor; index--) {
      if (used.has(index) || reserved.has(index)) continue
      if (!skipped.has(index)) {
        bridge = undefined
        break
      }
      bridge ??= index
    }
    if (bridge !== undefined) skipped.delete(bridge)
  }
  const indexes = Array.from({ length: last + 1 }, (_, index) => index).filter(
    (index) =>
      !skipped.has(index) ||
      index <= accountState.legacyIssuedReceiveIndex ||
      used.has(index) ||
      reserved.has(index),
  )
  return [...indexes, ...[...used].filter((index) => index > last).sort((a, b) => a - b)].map(
    (index) => {
      const address = addresses.payment('receive', index).address
      const entry: ListedPaymentAddress = { index, address, used: used.has(index) }
      if (reserved.has(index)) entry.unavailable = 'payout'
      else if (index <= accountState.reservedReceiveIndex) entry.unavailable = 'legacy-reservation'
      else if (
        index > lastIssuableIndex ||
        (entry.used && index > reachable) ||
        (!entry.used && skipped.has(index) && index > limit)
      )
        entry.unavailable = true
      return entry
    },
  )
}
