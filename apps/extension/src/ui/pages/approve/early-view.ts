import { browser } from 'wxt/browser'
import { sendOperation } from '../../../messaging/client'
import type { ApprovalView } from '../../../shared/approval-types'
import { sessionKeys } from '../../../shared/storage-keys'

export type AskedApprovalViewResult =
  | { kind: 'view'; view: ApprovalView }
  | { kind: 'locked' }
  | { kind: 'reload' }

type AskedApprovalView = {
  requestId: string
  settled: () => AskedApprovalViewResult | null
  take: () => Promise<AskedApprovalViewResult>
  cancel: () => void
}

let asked: AskedApprovalView | null = null
let activeAsked: AskedApprovalView | null = null

// Asks for the approval window's view in its first script, alongside app.state and before the
// approval UI loads. While Saffron is locked the router refuses approval.view before its handler
// runs, and any lock or unlock while in flight invalidates the answer so the window never shows a
// stale view across sessions.
export function askForApprovalView(requestId: string): void {
  asked?.cancel()
  asked = null
  activeAsked?.cancel()
  activeAsked = null

  if (!requestId) return

  let invalidationKind: 'locked' | 'reload' | null = null
  let settledView: AskedApprovalViewResult | null = null
  let taken = false
  let listening = true
  let resolveInvalidated: ((result: AskedApprovalViewResult) => void) | null = null

  const invalidation = new Promise<AskedApprovalViewResult>((resolve) => {
    resolveInvalidated = resolve
  })

  const detach = () => {
    if (!listening) return

    listening = false
    browser.storage.session.onChanged.removeListener(onChanged)
  }

  const finishInvalidation = (kind: 'locked' | 'reload') => {
    invalidationKind = kind
    detach()
    if (activeAsked === entry) activeAsked = null
    resolveInvalidated?.({ kind })
    resolveInvalidated = null
  }

  const onChanged = (changes: Record<string, { newValue?: unknown }>) => {
    const change = changes[sessionKeys.dataKey]

    if (!change) return

    const kind: 'locked' | 'reload' = change.newValue ? 'reload' : 'locked'

    // Before take(), stay attached so a lock followed by an unlock before mount triggers a reload.
    if (taken) finishInvalidation(kind)
    else invalidationKind = kind
  }

  browser.storage.session.onChanged.addListener(onChanged)

  const loaded = sendOperation('approval.view', { requestId })

  loaded.then(
    (view) => {
      if (invalidationKind === null) settledView = { kind: 'view', view }
    },
    () => undefined,
  )

  const entry: AskedApprovalView = {
    requestId,
    settled: () => (invalidationKind !== null ? { kind: invalidationKind } : settledView),
    cancel: () => finishInvalidation('reload'),
    take: () => {
      taken = true

      if (invalidationKind !== null) {
        detach()
        if (activeAsked === entry) activeAsked = null
        return Promise.resolve({ kind: invalidationKind })
      }

      const settled = loaded.then(
        (view): AskedApprovalViewResult => {
          detach()
          if (activeAsked === entry) activeAsked = null
          return invalidationKind !== null ? { kind: invalidationKind } : { kind: 'view', view }
        },
        (error) => {
          detach()
          if (activeAsked === entry) activeAsked = null
          if (invalidationKind !== null) return { kind: invalidationKind }

          throw error
        },
      )

      settled.catch(() => undefined)

      return Promise.race([settled, invalidation])
    },
  }

  asked = entry
}

// Synchronously consumes the prefetched result when it has already settled before mount so fast
// approvals commit alongside app.state without flashing the loading screen.
export function takeSettledApprovalView(requestId: string): AskedApprovalViewResult | null {
  if (!asked || asked.requestId !== requestId) return null

  const result = asked.settled()
  if (!result) return null

  const taken = asked
  asked = null
  taken.cancel()
  return result
}

export function takeAskedApprovalView(requestId: string): Promise<AskedApprovalViewResult> | null {
  const taken = asked

  asked = null

  if (!taken) return null
  if (taken.requestId !== requestId) {
    taken.cancel()
    return null
  }

  activeAsked = taken

  return taken.take()
}

export function cancelAskedApprovalView(): void {
  asked?.cancel()
  asked = null
  activeAsked?.cancel()
  activeAsked = null
}
