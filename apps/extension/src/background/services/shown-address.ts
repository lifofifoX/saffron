import { highestIndex, lastRecoverableIndex } from '@saffron/core'
import { sessionKeys } from '../../shared/storage-keys'
import type { ShownPaymentAddress, WalletNetwork } from '../../shared/wallet-types'
import { announceSyncedPrimary } from '../provider/site-events'
import { updateAccountState } from '../state/state-store'
import type { AccountState, WalletState } from '../state/wallet-state'
import { removeStorage, writeSession } from '../storage/extension-storage'
import { lastRecoverableOrdinalsIndex, primaryOrdinalsIndex } from './ordinals-addresses'
import { watchForLock } from './session'

type WindowReads = { readers: number; turn: Promise<unknown>; last?: { index: number } }
const windowReads = new Map<string, WindowReads>()

export type ProtectedWindowRead = {
  source: 'sync' | 'provider'
  window: WindowReads
  startedAfter: WindowReads['last']
}

export type ProtectedWindowProof = {
  read: ProtectedWindowRead
  index: number
  requireCurrent: () => void
  recheck: (through: number) => Promise<{ proven: number }>
}

export async function withProtectedWindowRead<Result>(
  accountKey: string,
  source: ProtectedWindowRead['source'],
  run: (read: ProtectedWindowRead) => Promise<Result>,
): Promise<Result> {
  const window: WindowReads = windowReads.get(accountKey) ?? { readers: 0, turn: Promise.resolve() }
  windowReads.set(accountKey, window)
  window.readers += 1
  try {
    return await run({ source, window, startedAfter: window.last })
  } finally {
    window.readers -= 1
    if (window.readers === 0) windowReads.delete(accountKey)
  }
}

// Two overlapping scans can observe confirmations in either order. If they disagree, read
// through the farther index again before committing, with no competing window write meanwhile.
function publishWindow(
  { read, index, requireCurrent, recheck }: ProtectedWindowProof,
  commit: (verifiedIndex?: number) => Promise<AccountState>,
): Promise<AccountState> {
  const { window, startedAfter } = read
  const next = window.turn.then(async () => {
    requireCurrent()
    const last = window.last
    const verifiedIndex =
      last && last !== startedAfter && last.index !== index
        ? (await recheck(Math.max(last.index, index))).proven
        : undefined
    const account = await commit(verifiedIndex)
    window.last = { index: account.confirmedOrdinalsIndex }
    return account
  })
  window.turn = next.catch(() => undefined)
  return next
}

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

// The payment address Receive shows: the issued one while it is unused, otherwise the one after
// the last used or reserved for a payout.
export function shownPaymentIndex(accountState: AccountState): number {
  return Math.max(
    accountState.issuedReceiveIndex,
    lastReservedReceiveIndex(accountState) + 1,
    highestIndex(accountState.usedReceiveIndexes) + 1,
  )
}

// Updates an account's state, and tells the pages which payment address Receive shows once the
// update moved it. A page remembers the addresses it last read and hears of a sync by its
// snapshot, so a move no snapshot follows would leave it offering the address before: one that a
// read that is no sync found paid, like a cosign check's, or that another window gave out. A lock
// lists what it removes before it removes it, so word written while one is under way would stay
// behind it, and is removed again.
export async function updateAddresses(
  walletId: string,
  network: WalletNetwork,
  update: (current: AccountState, state: WalletState) => AccountState,
  proof?: ProtectedWindowProof,
): Promise<AccountState> {
  const lockedSince = watchForLock()
  let told: ShownPaymentAddress | undefined
  function commit(verifiedIndex?: number) {
    return updateAccountState(walletId, network, (current, state) => {
      proof?.requireCurrent()
      let next = update(current, state)
      if (verifiedIndex !== undefined && verifiedIndex !== next.confirmedOrdinalsIndex)
        next = { ...next, confirmedOrdinalsIndex: verifiedIndex }
      const paymentIndex = shownOf(next)
      const windowChanged = next.confirmedReceiveIndex !== current.confirmedReceiveIndex
      const ordinalsChanged = next.confirmedOrdinalsIndex !== current.confirmedOrdinalsIndex
      const reservedReceiveCount = next.reservedReceiveIndexes.length
      const payoutsChanged = reservedReceiveCount !== current.reservedReceiveIndexes.length
      if (windowChanged || ordinalsChanged || payoutsChanged || paymentIndex !== shownOf(current)) {
        told = { walletId, network, paymentIndex }
        if (payoutsChanged) told.reservedReceiveCount = reservedReceiveCount
        if (windowChanged)
          told.lastRecoverableIndex = lastRecoverableIndex(next.confirmedReceiveIndex)
        if (ordinalsChanged) {
          told.lastRecoverableOrdinalsIndex = lastRecoverableOrdinalsIndex(next)
          if (primaryOrdinalsIndex(next) !== primaryOrdinalsIndex(current))
            told.primaryChanged = true
        }
      }
      return next
    })
  }
  const accountState = await (proof ? publishWindow(proof, commit) : commit())

  if (told) {
    await writeSession(sessionKeys.shownPaymentAddress, told)
    if (lockedSince()) await removeStorage('session', sessionKeys.shownPaymentAddress)
  }
  if (!lockedSince() && (proof?.read.source === 'sync' || told?.primaryChanged))
    void announceSyncedPrimary(walletId, network, Boolean(told?.primaryChanged)).catch(
      () => undefined,
    )

  return accountState
}

// Null until a sync has scanned the account: Receive shows no address before.
function shownOf(accountState: AccountState): number | null {
  return accountState.scanned ? shownPaymentIndex(accountState) : null
}
