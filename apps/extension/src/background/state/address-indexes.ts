import { highestIndex } from '@saffron/core'
import type { AccountState } from './wallet-state'

export function lastReservedReceiveIndex(account: AccountState): number {
  return Math.max(account.reservedReceiveIndex, account.reservedReceiveIndexes.at(-1) ?? -1)
}

export function withReservedReceiveIndexes(
  account: AccountState,
  indexes: readonly number[],
): AccountState {
  const reserved = new Set(account.reservedReceiveIndexes)
  for (const index of indexes) reserved.add(index)
  if (reserved.size === account.reservedReceiveIndexes.length) return account
  return { ...account, reservedReceiveIndexes: [...reserved].sort((a, b) => a - b) }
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

// The change indexes a broadcast took that no sync has found used yet: those past the last one a
// sync found used, up to the last one reserved.
export function awaitedChangeIndexes(accountState: AccountState): number[] {
  const indexes: number[] = []
  const firstIndex = highestIndex(accountState.usedChangeIndexes) + 1

  for (let index = firstIndex; index <= accountState.reservedChangeIndex; index += 1) {
    indexes.push(index)
  }

  return indexes
}

// Unused receive indexes Saffron has already handed out or reserved for a payout, so a payment to
// one is read on the first pass instead of triggering a second read after the scan.
export function awaitedReceiveIndexes(accountState: AccountState): number[] {
  const used = new Set(accountState.usedReceiveIndexes)
  const candidates = new Set<number>()

  if (accountState.issuedReceiveIndex >= 0 && !used.has(accountState.issuedReceiveIndex)) {
    candidates.add(accountState.issuedReceiveIndex)
  }
  if (accountState.reservedReceiveIndex >= 0 && !used.has(accountState.reservedReceiveIndex)) {
    candidates.add(accountState.reservedReceiveIndex)
  }
  for (const index of accountState.reservedReceiveIndexes) {
    if (!used.has(index)) candidates.add(index)
  }

  return [...candidates]
}

// Unused ordinals indexes the user added beyond index 0 (which every sync already reads).
export function awaitedOrdinalsIndexes(accountState: AccountState): number[] {
  if (accountState.addedOrdinalsIndexes.length === 0) return []

  const used = new Set(accountState.usedOrdinalsIndexes)

  return accountState.addedOrdinalsIndexes.filter((index) => index > 0 && !used.has(index))
}
