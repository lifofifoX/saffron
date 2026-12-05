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
