import { useSignal } from '@preact/signals'
import { Button, Notice } from '@saffron/ui'
import { useEffect } from 'preact/hooks'
import { browser } from 'wxt/browser'
import { OperationError } from '../../../messaging/client'
import { approvalPortName } from '../../../provider/provider-messages'
import type { ApprovalOptions, ApprovalWindowView } from '../../../shared/approval-types'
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
import { BroadcastApproval } from './broadcast-approval'
import { ConnectApproval } from './connect-approval'
import { cancelAskedApprovalView, takeAskedApprovalView } from './early-view'
import { KeyApproval } from './key-approval'
import { KeyProofApproval } from './key-proof-approval'
import { LoadingApproval } from './loading-approval'
import { MarketApproval } from './market-approval'
import { MessageApproval } from './message-approval'
import { PsbtApproval } from './psbt-approval'
import { RefusedApproval } from './refused-approval'
import { SendApproval } from './send-approval'
import { SetUpApproval } from './set-up-approval'
import { SignInApproval } from './sign-in-approval'
import { TransactionApproval } from './transaction-approval'
import { WalletApproval } from './wallet-approval'

const keepAliveMilliseconds = 20_000
const stoppedMessage = 'Saffron stopped while this request waited. Close this window and try again.'

export type ApprovalActions = {
  approve: (walletId: string, options?: Partial<ApprovalOptions>) => Promise<void>
  reject: () => Promise<void>
  rejectAndPause: (() => Promise<void>) | null // for a site that asked again within a minute
}

// origin: the site that asked, from the service worker, shown while the view loads.
export function ApprovalApp({ requestId, origin }: { requestId: string; origin: string }) {
  const view = useSignal<ApprovalWindowView | null>(null)
  const failure = useSignal<string | null>(null)
  const state = appState.value
  const unlocked = Boolean(state?.vault.unlocked)

  useEffect(() => {
    setLoadsSnapshots(false)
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

  useEffect(() => {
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
      .then((loaded) => {
        if (current && loaded) view.value = loaded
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

  const reject = async () => {
    await perform('approval.reject', { requestId, pauseSite: false })
  }

  if (!view.value) return <LoadingApproval origin={origin} reject={reject} />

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
    rejectAndPause: view.value.askedAgain
      ? async () => {
          await perform('approval.reject', { requestId, pauseSite: true })
        }
      : null,
  }

  switch (view.value.kind) {
    case 'portal-sign-in':
      return <SignInApproval view={view.value} actions={actions} />
    case 'portal-set-up':
      return <SetUpApproval view={view.value} actions={actions} />
    case 'miniscript-proof':
      return <KeyProofApproval view={view.value} actions={actions} />
    case 'miniscript-key':
      return <KeyApproval view={view.value} actions={actions} />
    case 'miniscript-wallet':
      return <WalletApproval view={view.value} actions={actions} />
    case 'miniscript-transaction':
      return <TransactionApproval view={view.value} actions={actions} />
    case 'connect':
      return <ConnectApproval view={view.value} actions={actions} />
    case 'sign-message':
      return <MessageApproval view={view.value} actions={actions} />
    case 'market-package':
      return <MarketApproval view={view.value} actions={actions} />
    case 'sign-psbt':
      return <PsbtApproval view={view.value} actions={actions} />
    case 'broadcast':
      return <BroadcastApproval view={view.value} actions={actions} />
    case 'send':
      return <SendApproval view={view.value} actions={actions} />
    case 'refused':
      return <RefusedApproval view={view.value} actions={actions} />
  }
}
