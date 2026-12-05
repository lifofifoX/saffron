import { computed, effect, signal } from '@preact/signals'
import { browser } from 'wxt/browser'
import { OperationError, sendOperation } from '../../messaging/client'
import type { OperationMap, OperationName } from '../../messaging/operations'
import { lockedAppState } from '../../shared/locked-state'
import { sessionKeys } from '../../shared/storage-keys'
import type {
  AppState,
  RemoteAppState,
  WalletNetwork,
  WalletSnapshot,
} from '../../shared/wallet-types'
import {
  cancelAskedAppState,
  loadsSnapshots,
  readSessionSnapshot,
  setLoadsSnapshots as setDocumentLoadsSnapshots,
  takeAskedAppState,
} from './early-state'
import { resetTo } from './navigation'

type SyncFailure = { target: string; message: string }

export const appState = signal<AppState | null>(null)

const syncsInFlight = signal<ReadonlySet<string>>(new Set())
const syncsUnderWay = new Map<string, Promise<void>>()
const syncFailure = signal<SyncFailure | null>(null)
export const syncResetCount = signal(0)
let syncGeneration = 0
// The wallet and network on screen, which a sync or another read is made for.
export const activeSyncTarget = computed(() => {
  const state = appState.value

  return state?.activeWalletId ? syncTargetOf(state.activeWalletId, state.settings.network) : null
})

export function syncTargetOf(walletId: string, network: WalletNetwork): string {
  return `${walletId}:${network}`
}

export const syncing = computed(() => {
  const target = activeSyncTarget.value

  return target !== null && syncsInFlight.value.has(target)
})
export const syncError = computed(() => syncFailure.value?.message ?? null)

// A failure belongs to the wallet and network it happened on.
effect(() => {
  if (syncFailure.peek()?.target !== activeSyncTarget.value) syncFailure.value = null
})

export const snapshot = computed(() => appState.value?.snapshot ?? null)
export const hasSnapshot = computed(() => snapshot.value !== null)
export const snapshotSyncedAt = computed(() => snapshot.value?.syncedAt)
export const activeWalletId = computed(() => appState.value?.activeWalletId ?? null)
export const activeNetwork = computed(() => appState.value?.settings.network ?? null)
export const isVaultUnlocked = computed(() => Boolean(appState.value?.vault.unlocked))
export const vaultExists = computed(() => Boolean(appState.value?.vault.exists))
export const hasWallets = computed(() => (appState.value?.wallets.length ?? 0) > 0)
export const primaryOrdinalsAddress = computed(() => appState.value?.primaryOrdinalsAddress ?? null)
export const inscriptionAddressesSetting = computed(
  () => appState.value?.settings.inscriptionAddresses ?? 'primary',
)
export const collectionsEnabled = computed(() => Boolean(appState.value?.settings.collections))
export const stalledInscriptionIds = computed(() => appState.value?.stalledInscriptions ?? null)

export const coinLabels = computed(() => appState.value?.coinLabels ?? {})
export const addressBook = computed(() => appState.value?.addressBook ?? [])
export const activeWallet = computed(() => {
  const state = appState.value

  return state?.wallets.find((wallet) => wallet.id === state.activeWalletId) ?? null
})

type RefreshWaiter = {
  resolve: (applied: boolean) => void
  reject: (error: unknown) => void
}

type ActiveSync = {
  key: string
  invalidated: boolean
}

// A page that opens locked asks for a passkey by itself, once; a lock while it is open doesn't.
let passkeyPromptDue: boolean | null = null
let stateGeneration = 0
let explicitGeneration = 0
let commitEpoch = 0
let sessionEpoch = 0
let refreshWaiters: RefreshWaiter[] = []
let liveState: AppState | null = null
let pendingWalletFollow: { from: string | null; id: number } | null = null
let followCounter = 0
const activeSyncs = new Set<ActiveSync>()
const sessionEndListeners = new Set<() => void>()
const lockCleanupListeners = new Set<() => void>()

export function currentSessionEpoch(): number {
  return sessionEpoch
}

export function onSessionInvalidated(listener: () => void): () => void {
  sessionEndListeners.add(listener)
  return () => {
    sessionEndListeners.delete(listener)
  }
}

export function onLockedTransition(listener: () => void): () => void {
  lockCleanupListeners.add(listener)
  return () => {
    lockCleanupListeners.delete(listener)
  }
}

function notifySessionInvalidated(): void {
  for (const listener of [...sessionEndListeners]) listener()
}

function notifyLockCleanup(): void {
  for (const listener of [...lockCleanupListeners]) listener()
}

// Approval windows need only vault and wallet metadata, never the active wallet's snapshot.
export function setLoadsSnapshots(enabled: boolean): void {
  setDocumentLoadsSnapshots(enabled)
  if (!enabled) liveState = null
}

function settleRefreshWaiters(applied: boolean): void {
  const waiters = refreshWaiters

  refreshWaiters = []
  for (const waiter of waiters) waiter.resolve(applied)
}

function rejectRefreshWaiters(error: unknown): void {
  const waiters = refreshWaiters

  refreshWaiters = []
  pendingWalletFollow = null
  for (const waiter of waiters) waiter.reject(error)
}

function commitAppState(state: AppState): void {
  passkeyPromptDue ??= state.vault.exists && !state.vault.unlocked

  const previous = appState.value

  // An authoritative transition from unlocked to locked invalidates any stale explicit wallet
  // selection, sync reply, drafts, or popup-memory restore, while a refresh merely confirming the
  // page is still locked preserves an in-flight unlock attempt.
  if (previous?.vault.unlocked && !state.vault.unlocked) {
    sessionEpoch += 1
    explicitGeneration += 1
    if (lockCleanupListeners.size === 0) resetSyncTracking()
    notifySessionInvalidated()
    notifyLockCleanup()
  }

  commitEpoch += 1

  const keptSnapshot =
    state.snapshot && previous?.snapshot && isShown(previous.snapshot, state.snapshot)
      ? previous.snapshot
      : state.snapshot
  const committed = keptSnapshot === state.snapshot ? state : { ...state, snapshot: keptSnapshot }
  const follow = pendingWalletFollow

  pendingWalletFollow = null
  liveState =
    committed.vault.unlocked &&
    committed.activeWalletId &&
    loadsSnapshots() &&
    browser.storage.session.onChanged.hasListener(onSnapshotSessionChanged)
      ? committed
      : null
  appState.value = committed

  if (follow !== null && committed.vault.unlocked && committed.activeWalletId !== follow.from) {
    resetTo({ name: 'home' })
  }
}

// Drops unlocked wallet data from the page immediately on lock and invalidates any in-flight state
// or snapshot loads while the fresh locked state is fetched.
export function clearUnlockedState(): void {
  sessionEpoch += 1
  explicitGeneration += 1
  stateGeneration += 1
  liveState = null
  pendingWalletFollow = null
  activeSyncs.clear()
  cancelAskedAppState()
  notifySessionInvalidated()

  const state = appState.value

  if (!state?.vault.unlocked) return

  appState.value = { ...lockedAppState(state.vault, state.settings), snapshot: null }
}

async function withSessionSnapshot(
  state: RemoteAppState,
  shouldCancel?: () => boolean,
): Promise<AppState> {
  if (!loadsSnapshots() || !state.vault.unlocked || !state.activeWalletId) {
    return { ...state, snapshot: null }
  }

  // While the live session watcher is attached to the same wallet and network, the snapshot on
  // screen is already kept current (including removals), so metadata refreshes avoid re-reading
  // hundreds of KB from session storage.
  if (
    liveState !== null &&
    appState.value === liveState &&
    browser.storage.session.onChanged.hasListener(onSnapshotSessionChanged) &&
    liveState.activeWalletId === state.activeWalletId &&
    liveState.settings.network === state.settings.network
  ) {
    return { ...state, snapshot: liveState.snapshot }
  }

  return {
    ...state,
    snapshot: await readSessionSnapshot(state.activeWalletId, state.settings.network, shouldCancel),
  }
}

// Runs an explicit state-changing operation (unlock or wallet switch). Passive refreshes cannot
// discard its result or swallow its error while the operation is in flight; once it answers, its
// snapshot load yields only to a lock, a newer explicit operation, or a newer committed state.
export async function applyStateFrom(
  load: (isStale: () => boolean) => Promise<RemoteAppState | null>,
): Promise<boolean> {
  const startedSession = sessionEpoch
  const startedExplicit = ++explicitGeneration
  const isStale = () => startedSession !== sessionEpoch || startedExplicit !== explicitGeneration

  let state: RemoteAppState | null

  try {
    state = await load(isStale)
  } catch (error) {
    if (isStale()) return false
    throw error
  }

  if (isStale() || !state) return false

  // Retire passive refreshes started before this explicit operation answered, while letting any
  // newer refresh started afterward supersede this snapshot load only if it actually commits.
  const snapshotGeneration = ++stateGeneration
  const commitBeforeSnapshot = commitEpoch
  const isSnapshotStale = () => isStale() || commitBeforeSnapshot !== commitEpoch

  let loaded: AppState

  try {
    loaded = await withSessionSnapshot(state, isSnapshotStale)
  } catch (error) {
    if (snapshotGeneration === stateGeneration) rejectRefreshWaiters(error)
    if (isSnapshotStale()) return false
    throw error
  }

  if (isSnapshotStale()) {
    if (snapshotGeneration === stateGeneration) settleRefreshWaiters(false)
    return false
  }

  commitAppState(loaded)
  if (snapshotGeneration === stateGeneration) {
    stateGeneration += 1
    cancelAskedAppState()
    settleRefreshWaiters(false)
  }

  return true
}

export function refreshAppState(): Promise<boolean> {
  const taken = takeAskedAppState()

  if (!taken) cancelAskedAppState()

  const generation = ++stateGeneration
  const isSuperseded = () => generation !== stateGeneration

  return new Promise<boolean>((resolve, reject) => {
    refreshWaiters.push({ resolve, reject })

    void (async () => {
      if (taken) {
        let prefetched: AppState | null

        try {
          prefetched = await taken
        } catch (error) {
          if (!isSuperseded()) rejectRefreshWaiters(error)
          return
        }

        if (isSuperseded()) return

        if (prefetched) {
          commitAppState(loadsSnapshots() ? prefetched : { ...prefetched, snapshot: null })
          settleRefreshWaiters(true)
          return
        }
      }

      let state: RemoteAppState

      try {
        state = await sendOperation('app.state', null)
      } catch (error) {
        if (isSuperseded()) return

        rejectRefreshWaiters(error)
        return
      }

      if (isSuperseded()) return

      let loaded: AppState

      try {
        loaded = await withSessionSnapshot(state, isSuperseded)
      } catch (error) {
        if (!isSuperseded()) rejectRefreshWaiters(error)
        return
      }

      if (isSuperseded()) return

      commitAppState(loaded)
      settleRefreshWaiters(true)
    })()
  })
}

export function takePasskeyPrompt(): boolean {
  const due = passkeyPromptDue === true

  passkeyPromptDue = false

  return due
}

export async function perform<Name extends OperationName>(
  operation: Name,
  payload: OperationMap[Name]['request'],
): Promise<OperationMap[Name]['response']> {
  try {
    return await sendOperation(operation, payload, appState.value?.activeWalletId ?? null)
  } catch (error) {
    if (error instanceof OperationError && error.code === 'locked') await refreshAppState()
    if (error instanceof OperationError && error.code === 'wallet-changed')
      await followActiveWallet()

    throw error
  }
}

// One sync at a time for a wallet and network: a call while one is under way gets that one, so
// what follows it can wait for it.
export function syncWallet(): Promise<void> {
  const state = appState.value
  const target = activeSyncTarget.value

  if (!target || !state?.activeWalletId) return Promise.resolve()

  const underWay = syncsUnderWay.get(target)

  if (underWay) return underWay

  const sync = runSync(target, state.activeWalletId, state.settings.network).finally(() => {
    if (syncsUnderWay.get(target) === sync) syncsUnderWay.delete(target)
  })

  syncsUnderWay.set(target, sync)

  return sync
}

async function runSync(
  target: string,
  startedWalletId: string,
  startedNetwork: WalletNetwork,
): Promise<void> {
  const startedGeneration = syncGeneration
  const tracker: ActiveSync = {
    key: sessionKeys.snapshot(startedWalletId, startedNetwork),
    invalidated: false,
  }

  activeSyncs.add(tracker)
  syncsInFlight.value = new Set([...syncsInFlight.value, target])

  try {
    const next = await perform('wallet.sync', null)

    if (startedGeneration !== syncGeneration) return
    if (
      !tracker.invalidated &&
      next.walletId === startedWalletId &&
      next.network === startedNetwork
    ) {
      applySnapshot(next)
    }

    if (syncFailure.value?.target === target) syncFailure.value = null
  } catch (error) {
    if (startedGeneration !== syncGeneration || target !== activeSyncTarget.value) return

    syncFailure.value = { target, message: errorMessage(error) }
  } finally {
    activeSyncs.delete(tracker)
    if (startedGeneration === syncGeneration) {
      syncsInFlight.value = new Set(
        [...syncsInFlight.value].filter((inFlight) => inFlight !== target),
      )
    }
  }
}

// A sync that was running when the wallet locked must neither block the first
// sync after unlocking nor show its locked error then.
export function resetSyncTracking(): void {
  syncGeneration += 1
  syncResetCount.value += 1
  syncsInFlight.value = new Set()
  syncsUnderWay.clear()
  syncFailure.value = null
  activeSyncs.clear()
}

function onSnapshotSessionChanged(changes: Record<string, { newValue?: unknown }>): void {
  for (const tracker of activeSyncs) {
    if (tracker.key in changes) tracker.invalidated = true
  }

  const state = appState.value

  if (!state?.vault.unlocked || !state.activeWalletId) return

  const key = sessionKeys.snapshot(state.activeWalletId, state.settings.network)

  if (!(key in changes)) return

  const next = changes[key]?.newValue as WalletSnapshot | undefined

  if (next) {
    applySnapshot(next)
    return
  }

  if (state.snapshot !== null) {
    const cleared = { ...state, snapshot: null }

    if (liveState === state) liveState = cleared
    appState.value = cleared
  }
}

export function watchSnapshots(): void {
  if (!browser.storage.session.onChanged.hasListener(onSnapshotSessionChanged)) {
    browser.storage.session.onChanged.addListener(onSnapshotSessionChanged)
  }
}

// Another Saffron window switched wallets: show the active one from Home, so nothing here acts on a
// wallet the screen no longer names.
export async function followActiveWallet(): Promise<void> {
  const id = ++followCounter

  if (appState.value?.vault.unlocked && pendingWalletFollow === null) {
    pendingWalletFollow = { from: appState.value.activeWalletId, id }
  }

  try {
    await refreshAppState()
  } catch (error) {
    if (pendingWalletFollow?.id === id) pendingWalletFollow = null
    throw error
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function applySnapshot(next: WalletSnapshot): void {
  const state = appState.value

  if (!state?.vault.unlocked || state.activeWalletId !== next.walletId) return
  if (state.settings.network !== next.network) return
  if (isShown(state.snapshot, next)) return

  const updated = { ...state, snapshot: next }

  if (liveState === state) liveState = updated
  appState.value = updated
}

// A sync's answer and its storage change carry the same snapshot, which is shown once. A read of
// the collections API changes the snapshot of a sync already shown, and only a later read's
// answer replaces the one on screen. An immediate coin-lock patch keeps the same sync time while
// changing protection reasons or balances, so those changes are never suppressed.
function isShown(shown: WalletSnapshot | null, next: WalletSnapshot): boolean {
  if (
    shown?.walletId !== next.walletId ||
    shown.network !== next.network ||
    shown.syncedAt !== next.syncedAt ||
    (next.collections?.readAt ?? 0) > (shown.collections?.readAt ?? 0)
  ) {
    return false
  }

  if (
    shown.balances.available !== next.balances.available ||
    shown.balances.protected !== next.balances.protected ||
    shown.utxos.length !== next.utxos.length
  ) {
    return false
  }

  for (let index = 0; index < shown.utxos.length; index += 1) {
    const left = shown.utxos[index]?.protectionReasons
    const right = next.utxos[index]?.protectionReasons

    if (left?.length !== right?.length) return false
    if (left && right && left.some((reason, position) => reason !== right[position])) return false
  }

  return true
}
