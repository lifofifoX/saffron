import {
  highestIndex,
  lastIssuableIndex,
  lastReachableUsedIndex,
  lastRecoverableIndex,
} from '@saffron/core'
import type { AccountState } from './wallet-state'

export function lastReservedReceiveIndex(account: AccountState): number {
  return Math.max(account.reservedReceiveIndex, account.reservedReceiveIndexes.at(-1) ?? -1)
}

// Older wallets kept only the last issued index. A lower payment or reservation could have
// made issuance jump, or arrived after the intervening addresses were given out.
export function previouslySkippedReceiveIndexes(account: AccountState): number[] {
  const issued = account.issuedReceiveIndex
  const beforeIssuance = highestIndex(
    [...account.usedReceiveIndexes, ...account.reservedReceiveIndexes].filter(
      (index) => index < issued,
    ),
  )
  const last = Math.min(
    Math.max(lastReservedReceiveIndex(account), beforeIssuance),
    lastIssuableIndex,
  )
  const recoverable = lastRecoverableIndex(lastReachableUsedIndex(account.usedReceiveIndexes))
  const first = Math.max(recoverable, account.reservedReceiveIndex) + 1
  const skipped: number[] = []
  for (let index = first; index <= last; index++) {
    if (index <= beforeIssuance || index > issued) skipped.push(index)
  }
  return skipped
}

// A distant payment can be remembered without moving fresh addresses outside seed discovery.
// An actual payout reservation still advances the local wallet beyond the reserved address.
export function receiveIssuanceAnchor(account: AccountState): number {
  return Math.max(
    lastReachableUsedIndex(account.usedReceiveIndexes),
    lastReservedReceiveIndex(account),
  )
}

export function firstUnpaidReceiveIndex(account: AccountState, first: number): number {
  const used = new Set(account.usedReceiveIndexes)
  let index = first
  while (used.has(index)) index += 1
  return index
}

export function withReservedReceiveIndexes(
  account: AccountState,
  indexes: readonly number[],
): AccountState {
  const reserved = new Set(account.reservedReceiveIndexes)
  for (const index of indexes) reserved.add(index)
  if (reserved.size === account.reservedReceiveIndexes.length) return account
  const reservedReceiveIndexes = [...reserved].sort((a, b) => a - b)
  const previous = Math.max(account.issuedReceiveIndex, lastReservedReceiveIndex(account))
  const last = reservedReceiveIndexes.at(-1) ?? -1
  const skippedReceiveIndexes = [...account.skippedReceiveIndexes]
  for (let index = previous + 1; index < last; index++) {
    if (!reserved.has(index)) skippedReceiveIndexes.push(index)
  }
  return { ...account, reservedReceiveIndexes, skippedReceiveIndexes }
}

// What the account's syncs found used so far and the last receive address it handed out, with no
// server asked.
export function storedUsedIndexes(accountState: AccountState) {
  return {
    receive: accountState.usedReceiveIndexes,
    change: accountState.usedChangeIndexes,
    ordinals: accountState.usedOrdinalsIndexes,
    handedOutReceive: Math.max(
      accountState.issuedReceiveIndex,
      lastReservedReceiveIndex(accountState),
    ),
  }
}

// Change a broadcast took that no sync has found used yet. A used index discovered above the
// last reservation says nothing about payments to recent change below it.
export function awaitedChangeIndexes(accountState: AccountState): number[] {
  const indexes: number[] = []
  const reserved = accountState.reservedChangeIndex
  const firstIndex =
    highestIndex(accountState.usedChangeIndexes.filter((index) => index <= reserved)) + 1

  for (let index = firstIndex; index <= reserved; index += 1) {
    indexes.push(index)
  }

  return indexes
}
