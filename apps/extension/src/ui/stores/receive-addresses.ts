import { signal } from '@preact/signals'
import { browser } from 'wxt/browser'
import { sessionKeys } from '../../shared/storage-keys'
import type { ReceiveAnswer, ShownPaymentAddress } from '../../shared/wallet-types'
import {
  activeSyncTarget,
  appState,
  refreshAppState,
  snapshot,
  syncResetCount,
  syncTargetOf,
} from './app'

export type ReceiveContext = {
  target: string
  syncedAt: number | undefined
  reset: number
  changes: number
}

// Discard a read that began before this page started changing the addresses.
let changesStarted = 0

// The payment address the service worker last said Receive shows, by wallet and network. It
// says so whenever that address moves, and no snapshot follows a move made by a read that is no
// sync, like a cosign check's, which found the address paid, or by another window, which gave out
// the next one. That address only moves on, so an answer that names an earlier one is an old
// one. What was said before a lock, which removes it from session storage, no longer counts.
type ToldAddress = ShownPaymentAddress & { reset: number }

const toldAddresses = signal<ReadonlyMap<string, ToldAddress>>(new Map())

export function watchShownAddress(): void {
  browser.storage.session.onChanged.addListener((changes) => {
    const told = changes[sessionKeys.shownPaymentAddress]?.newValue as
      | ShownPaymentAddress
      | undefined

    if (!told) return

    const target = syncTargetOf(told.walletId, told.network)
    toldAddresses.value = new Map(toldAddresses.value).set(target, {
      ...toldPaymentAddress(target),
      ...told,
      reset: syncResetCount.value,
    })
    if (told.primaryChanged && target === activeSyncTarget.value)
      void refreshAppState().catch(() => undefined)
  })
}

// What the service worker last said of a wallet and network, the one on screen unless another is
// named: undefined until it has said.
export function toldPaymentAddress(target = activeSyncTarget.value ?? ''): ToldAddress | undefined {
  const told = toldAddresses.value.get(target)

  return told?.reset === syncResetCount.value ? told : undefined
}

// Whether an answer names the payment address the service worker last said Receive shows, or a
// later one, for the wallet and network on screen. One that names an
// earlier address is an old one. One that names a later address is the wallet's newer word: the
// service worker's is still on its way, or never came.
export function namesShownAddress(answer: ReceiveAnswer): boolean {
  const told = toldPaymentAddress()
  if (!told || told.paymentIndex === null) return true
  if (!answer || answer.paymentIndex < told.paymentIndex) return false
  if (answer.paymentIndex > told.paymentIndex || told.lastRecoverableIndex === undefined)
    return true

  // Confirmation can make the current address available without moving its index.
  return (answer.payment !== null) === answer.paymentIndex <= told.lastRecoverableIndex
}

function sameWallet(left: ReceiveContext, right: ReceiveContext): boolean {
  return left.target === right.target && left.reset === right.reset
}

// Captures the active wallet, network, snapshot and sync generation when a receive request starts,
// so a late reply after switching wallets or syncing is discarded.
export function currentReceiveContext(): ReceiveContext | null {
  const target = activeSyncTarget.value

  if (!appState.value?.vault.unlocked || !target) return null

  return {
    target,
    syncedAt: snapshot.value?.syncedAt,
    reset: syncResetCount.value,
    changes: changesStarted,
  }
}

export function isCurrentReceiveContext(context: ReceiveContext | null): boolean {
  const current = currentReceiveContext()

  return (
    context !== null &&
    current !== null &&
    sameWallet(context, current) &&
    context.syncedAt === current.syncedAt &&
    context.changes === current.changes
  )
}

// Whether the page still shows the wallet and network something was asked on, with no lock since.
// A change to the wallet's addresses is answered for them whatever sync landed meanwhile, where a
// read's answer is another read's to give by then.
export function isSameReceiveWallet(context: ReceiveContext | null): boolean {
  const current = currentReceiveContext()

  return context !== null && current !== null && sameWallet(context, current)
}

export function startReceiveChange(): ReceiveContext | null {
  changesStarted += 1

  return currentReceiveContext()
}
