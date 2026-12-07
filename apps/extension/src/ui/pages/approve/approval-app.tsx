import { useSignal } from '@preact/signals'
import { Button, Notice } from '@saffron/ui'
import type { ComponentType } from 'preact'
import { useLayoutEffect, useState } from 'preact/hooks'
import { browser } from 'wxt/browser'
import { OperationError } from '../../../messaging/client'
import { approvalPortName } from '../../../provider/provider-messages'
import type {
  ApprovalOptions,
  ApprovalView,
  ApprovalViewHint,
} from '../../../shared/approval-types'
import { watchLock } from '../../session/lock'
import { watchUserActivity } from '../../session/user-activity'
import {
  appState,
  errorMessage,
  perform,
  refreshAppState,
  setLoadsSnapshots,
} from '../../stores/app'
import { UnlockScreen } from '../popup/unlock-screen'
import { ApprovalSettleScope } from './approval-layout'
import { cancelAskedApprovalView, takeAskedApprovalView } from './early-view'
import { LoadingApproval } from './loading-approval'

const keepAliveMilliseconds = 20_000
const stoppedMessage = 'Saffron stopped while this request waited. Close this window and try again.'

export type ApprovalActions = {
  approve: (walletId: string, options?: Partial<ApprovalOptions>) => Promise<void>
  reject: (pauseSite?: boolean) => Promise<void>
}

type ApprovalScreenProps<View extends ApprovalView = ApprovalView> = {
  view: View
  actions: ApprovalActions
}

const approvalLoaders: {
  [Kind in ApprovalView['kind']]: () => Promise<
    ComponentType<ApprovalScreenProps<Extract<ApprovalView, { kind: Kind }>>>
  >
} = {
  'portal-sign-in': () => import('./sign-in-approval').then((module) => module.SignInApproval),
  'portal-set-up': () => import('./set-up-approval').then((module) => module.SetUpApproval),
  'miniscript-proof': () =>
    import('./key-proof-approval').then((module) => module.KeyProofApproval),
  'miniscript-key': () => import('./key-approval').then((module) => module.KeyApproval),
  'miniscript-wallet': () => import('./wallet-approval').then((module) => module.WalletApproval),
  'miniscript-transaction': () =>
    import('./transaction-approval').then((module) => module.TransactionApproval),
  connect: () => import('./connect-approval').then((module) => module.ConnectApproval),
  'sign-message': () => import('./message-approval').then((module) => module.MessageApproval),
  'market-package': () => import('./market-approval').then((module) => module.MarketApproval),
  'sign-psbt': () => import('./psbt-approval').then((module) => module.PsbtApproval),
  broadcast: () => import('./broadcast-approval').then((module) => module.BroadcastApproval),
  send: () => import('./send-approval').then((module) => module.SendApproval),
  refused: () => import('./refused-approval').then((module) => module.RefusedApproval),
}

const loadedApprovals = new Map<ApprovalView['kind'], ComponentType<ApprovalScreenProps>>()
const loadingApprovals = new Map<
  ApprovalView['kind'],
  Promise<ComponentType<ApprovalScreenProps>>
>()

function loadApprovalScreen(
  kind: ApprovalView['kind'],
): Promise<ComponentType<ApprovalScreenProps>> {
  const existing = loadedApprovals.get(kind)
  if (existing) return Promise.resolve(existing)

  const pending = loadingApprovals.get(kind)
  if (pending) return pending

  const loading = (approvalLoaders[kind] as () => Promise<ComponentType<ApprovalScreenProps>>)()
    .then((resolved) => {
      loadedApprovals.set(kind, resolved)
      return resolved
    })
    .finally(() => {
      loadingApprovals.delete(kind)
    })

  loadingApprovals.set(kind, loading)
  return loading
}

function LazyApprovalView({
  view,
  origin,
  walletName,
  hint,
  onReady,
  actions,
}: {
  view: ApprovalView
  origin: string
  walletName?: string
  hint?: ApprovalViewHint | null
  onReady: () => void
  actions: ApprovalActions
}) {
  const [Component, setComponent] = useState<ComponentType<ApprovalScreenProps> | null>(
    () => loadedApprovals.get(view.kind) ?? null,
  )
  const [loadError, setLoadError] = useState<string | null>(null)

  useLayoutEffect(() => {
    const cached = loadedApprovals.get(view.kind)
    if (cached) {
      setComponent(() => cached)
      setLoadError(null)
      return
    }

    let current = true
    setComponent(null)
    setLoadError(null)

    loadApprovalScreen(view.kind)
      .then((resolved) => {
        if (!current) return
        setComponent(() => resolved)
        onReady()
      })
      .catch((caught) => {
        if (current) setLoadError(errorMessage(caught))
      })

    return () => {
      current = false
    }
  }, [view.kind])

  if (loadError) {
    return (
      <div class="flex flex-col gap-3 p-5">
        <Notice>{loadError}</Notice>
        <Button variant="secondary" onClick={() => actions.reject().catch(() => window.close())}>
          Reject
        </Button>
      </div>
    )
  }

  if (!Component) {
    return (
      <LoadingApproval
        origin={origin}
        kind={view.kind}
        hint={hint ?? null}
        reject={actions.reject}
        {...(walletName ? { walletName } : {})}
      />
    )
  }

  return <Component view={view} actions={actions} />
}

function isApprovalKind(value: string | null | undefined): value is ApprovalView['kind'] {
  return typeof value === 'string' && Object.hasOwn(approvalLoaders, value)
}

function isApprovalHint(value: string | null | undefined): value is ApprovalViewHint {
  return value === 'listing' || value === 'purchase'
}

export function preloadApprovalScreen(kind: string | null | undefined): void {
  if (isApprovalKind(kind)) loadApprovalScreen(kind).catch(() => undefined)
}

// origin: the site that asked, from the service worker, shown while the view loads.
export function ApprovalApp({
  requestId,
  origin,
  initialKind,
  initialHint,
}: {
  requestId: string
  origin: string
  initialKind?: string | null
  initialHint?: string | null
}) {
  const view = useSignal<ApprovalView | null>(null)
  const failure = useSignal<string | null>(null)
  const loadedRevision = useSignal(0)
  const state = appState.value
  const unlocked = Boolean(state?.vault.unlocked)
  const loadingKind = isApprovalKind(initialKind) ? initialKind : null
  const loadingHint = isApprovalHint(initialHint) ? initialHint : null

  // Both loads start as the window mounts and as the state lands, not a paint later, which an
  // effect waits for: a view asked for as the window opened is drawn by the first paint it can be.
  useLayoutEffect(() => {
    setLoadsSnapshots(false)
    preloadApprovalScreen(initialKind)
    const stopLockWatch = watchLock()
    watchUserActivity()
    refreshAppState().catch((error) => {
      failure.value = errorMessage(error)
    })

    const port = browser.runtime.connect({ name: approvalPortName })
    const timer = setInterval(() => port.postMessage('keep-alive'), keepAliveMilliseconds)

    port.onDisconnect.addListener(() => {
      clearInterval(timer)
      failure.value = stoppedMessage
    })

    return () => {
      clearInterval(timer)
      stopLockWatch()
      cancelAskedApprovalView()
      setLoadsSnapshots(true)
    }
  }, [])

  useLayoutEffect(() => {
    // A view from before a lock may be stale, so the window shows none until it loads again, and
    // a load still under way when Saffron locks is dropped.
    view.value = null

    if (!unlocked) {
      if (state !== null) cancelAskedApprovalView()
      return
    }

    let current = true

    const load = async () => {
      const prefetched = takeAskedApprovalView(requestId)

      if (prefetched) {
        try {
          const result = await prefetched

          if (result.kind === 'view') return result.view
          if (result.kind === 'locked') {
            await refreshAppState()
            return null
          }
          if (!current) return null
        } catch (error) {
          if (error instanceof OperationError && error.code === 'locked') {
            await refreshAppState()
          }

          throw error
        }
      }

      return perform('approval.view', { requestId })
    }

    load()
      .then(async (loaded) => {
        if (!current || !loaded) return
        // Preload the screen's chunk before swapping out LoadingApproval if it resolves cleanly.
        if (!loadedApprovals.has(loaded.kind)) {
          await loadApprovalScreen(loaded.kind).catch(() => undefined)
        }
        if (current) view.value = loaded
      })
      .catch((error) => {
        // A lock brings the unlock screen back by itself.
        if (!current || (error instanceof OperationError && error.code === 'locked')) return

        failure.value = errorMessage(error)
      })

    return () => {
      current = false
    }
  }, [unlocked, state === null])

  if (failure.value) {
    return (
      <div class="flex flex-col gap-3 p-5">
        <Notice>{failure.value}</Notice>
        <Button variant="secondary" onClick={() => window.close()}>
          Close
        </Button>
      </div>
    )
  }

  if (!state) return null

  if (!state.vault.exists) {
    return (
      <div class="p-5">
        <Notice>Set up Saffron from its toolbar button first, then try again.</Notice>
      </div>
    )
  }

  if (!unlocked) return <UnlockScreen offersReset={false} />

  const activeWalletName = state.wallets.find((wallet) => wallet.id === state.activeWalletId)?.name
  const reject = async (pauseSite = false) => {
    await perform('approval.reject', { requestId, pauseSite })
  }
  const actions: ApprovalActions = {
    approve: async (walletId, options = {}) => {
      await perform('approval.approve', {
        requestId,
        walletId,
        recipientChecked: options.recipientChecked ?? false,
        ledger: options.ledger ?? null,
        pathIndex: options.pathIndex ?? null,
        preimages: options.preimages ?? [],
        ...(options.backupConfirmed ? { backupConfirmed: true } : {}),
        ...(options.existingConnectionOnly ? { existingConnectionOnly: true } : {}),
      })
    },
    reject,
  }
  const loadedView = view.value
  void loadedRevision.value
  const screenReady = loadedView !== null && loadedApprovals.has(loadedView.kind)

  return (
    <ApprovalSettleScope ready={screenReady}>
      {loadedView ? (
        <LazyApprovalView
          key={loadedView.kind}
          view={loadedView}
          origin={origin}
          hint={loadingHint}
          onReady={() => {
            loadedRevision.value += 1
          }}
          actions={actions}
          {...(activeWalletName ? { walletName: activeWalletName } : {})}
        />
      ) : (
        <LoadingApproval
          origin={origin}
          kind={loadingKind}
          hint={loadingHint}
          reject={reject}
          {...(activeWalletName ? { walletName: activeWalletName } : {})}
        />
      )}
    </ApprovalSettleScope>
  )
}
