import {
  isScannedIndex,
  lastRecoverableIndex,
  networks,
  protectedWindowFullMessage,
  unusedAddressesMessage,
} from '@saffron/core'
import type { ReceiveAddresses, WalletNetwork } from '../../shared/wallet-types'
import { loadWalletState } from '../state/state-store'
import { type AccountState, accountStateFor, type WalletRecord } from '../state/wallet-state'
import {
  chainAddresses,
  type WalletAddress,
  type WalletAddresses,
  walletAddresses,
} from './wallet-addresses'

export const oneOrdinalsAddressMessage = 'This wallet has one protected address.'
export const unlistedOrdinalsAddressMessage = "This wallet doesn't list that protected address."
export const keptOrdinalsAddressMessage =
  'Only a protected address you added, and nothing has paid, can be removed.'

type ListedOrdinalsAddresses = Pick<
  ReceiveAddresses,
  'ordinals' | 'ordinalsIndex' | 'ordinalsAddresses' | 'ordinalsChain'
>

// The ordinals addresses a wallet lists, by index: the first, every one a sync found used and
// those the user added.
export function ordinalsIndexes(accountState: AccountState): number[] {
  const listed = new Set([
    0,
    ...accountState.usedOrdinalsIndexes,
    ...accountState.addedOrdinalsIndexes,
  ])

  return [...listed].sort((left, right) => left - right)
}

// An added address nothing has paid can go: adding one brings it back, and a scan reads it
// either way.
export function isRemovableOrdinalsIndex(accountState: AccountState, index: number): boolean {
  return (
    accountState.addedOrdinalsIndexes.includes(index) &&
    !accountState.usedOrdinalsIndexes.includes(index)
  )
}

export function lastRecoverableOrdinalsIndex(accountState: AccountState): number {
  return lastRecoverableIndex(accountState.confirmedOrdinalsIndex)
}

export function primaryOrdinalsIndex(accountState: AccountState): number {
  return accountState.chosenOrdinalsIndex <= lastRecoverableOrdinalsIndex(accountState)
    ? accountState.chosenOrdinalsIndex
    : 0
}

// Adds the first index the list lacks, and leaves the primary as it is. None is added past a full
// gap of unused ones, where a scan would not find it.
export function withAddedOrdinalsAddress(accountState: AccountState): AccountState {
  const listed = new Set(ordinalsIndexes(accountState))
  let index = 0

  while (listed.has(index)) index += 1

  if (!isScannedIndex(accountState.usedOrdinalsIndexes, index))
    throw new Error(unusedAddressesMessage)
  if (index > lastRecoverableOrdinalsIndex(accountState))
    throw new Error(protectedWindowFullMessage)

  return {
    ...accountState,
    addedOrdinalsIndexes: [...accountState.addedOrdinalsIndexes, index],
  }
}

// Makes a listed address the primary: the one the wallet uses, which `chosenOrdinalsIndex` keeps.
export function withChosenOrdinalsAddress(accountState: AccountState, index: number): AccountState {
  if (!ordinalsIndexes(accountState).includes(index)) {
    throw new Error(unlistedOrdinalsAddressMessage)
  }

  if (index > lastRecoverableOrdinalsIndex(accountState))
    throw new Error(protectedWindowFullMessage)
  return { ...accountState, chosenOrdinalsIndex: index }
}

// Removing the primary makes the one listed before it the primary.
export function withoutOrdinalsAddress(accountState: AccountState, index: number): AccountState {
  if (!isRemovableOrdinalsIndex(accountState, index)) throw new Error(keptOrdinalsAddressMessage)

  const kept = {
    ...accountState,
    addedOrdinalsIndexes: accountState.addedOrdinalsIndexes.filter((added) => added !== index),
  }

  if (accountState.chosenOrdinalsIndex !== index) return kept

  const before = ordinalsIndexes(kept).findLast((listed) => listed < index) ?? 0

  return { ...kept, chosenOrdinalsIndex: before }
}

// What Receive shows of the ordinals lane.
export function listedOrdinalsAddresses(
  addresses: WalletAddresses,
  accountState: AccountState,
): ListedOrdinalsAddresses {
  if (!addresses.ordinalsChain) return onlyOrdinalsAddress(addresses)

  const primary = primaryOrdinalsIndex(accountState)

  return {
    ordinals: addresses.ordinals(primary).address,
    ordinalsIndex: primary,
    ordinalsAddresses: ordinalsIndexes(accountState).map((index) => ({
      index,
      address: addresses.ordinals(index).address,
      removable: isRemovableOrdinalsIndex(accountState, index),
      ...(index > lastRecoverableOrdinalsIndex(accountState) && { unavailable: true as const }),
    })),
    ordinalsChain: true,
  }
}

// The same, of a lane that is one address.
export function onlyOrdinalsAddress(addresses: WalletAddresses): ListedOrdinalsAddresses {
  const { address } = addresses.ordinals(0)

  return {
    ordinals: address,
    ordinalsIndex: 0,
    ordinalsAddresses: [{ index: 0, address, removable: false }],
    ordinalsChain: false,
  }
}

// The primary ordinals address of a wallet whose lane has several, by which a page tells the
// inscriptions on it from those on the wallet's other ordinals addresses. Null of a wallet with
// one ordinals address, and of a Ledger on another network.
export function primaryOfSeveral(
  record: WalletRecord,
  network: WalletNetwork,
  accountState: AccountState,
): string | null {
  const addresses = chainAddresses(record, networks[network])

  return addresses ? addresses.ordinals(primaryOrdinalsIndex(accountState)).address : null
}

export function primaryOrdinalsAddress(
  addresses: WalletAddresses,
  account: AccountState,
): WalletAddress {
  return addresses.ordinals(addresses.ordinalsChain ? primaryOrdinalsIndex(account) : 0)
}

// The primary ordinals address: the one the wallet uses, shows to sites and returns coins to.
export async function chosenOrdinalsAddress(
  record: WalletRecord,
  network: WalletNetwork,
): Promise<WalletAddress> {
  const addresses = await walletAddresses(record, networks[network])

  if (!addresses.ordinalsChain) return addresses.ordinals(0)

  const accountState = accountStateFor(await loadWalletState(), record.id, network)

  return primaryOrdinalsAddress(addresses, accountState)
}
