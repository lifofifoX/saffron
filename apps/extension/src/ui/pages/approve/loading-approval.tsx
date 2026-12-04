import { Notice, SaffronMark } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { footerClass } from '../../components/screen'
import { errorMessage } from '../../stores/app'
import { RejectButton } from './reject-button'

// A view can read the chain for seconds, so the window says so, and the user can still say no.
export function LoadingApproval({
  origin,
  reject,
}: {
  origin: string
  reject: (pauseSite?: boolean) => Promise<void>
}) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function rejectRequest(pauseSite: boolean) {
    setWorking(true)
    setError(null)

    try {
      await reject(pauseSite)
    } catch (caught) {
      setError(errorMessage(caught))
      setWorking(false)
    }
  }

  return (
    <div class="flex h-full flex-col">
      <header class="flex shrink-0 items-center gap-3 px-4 pt-4 pb-2">
        <SaffronMark size={24} />
        <div class="min-w-0">
          <h1 class="text-base font-semibold">Loading request</h1>
          <p class="break-all text-xs text-content-muted" data-testid="approval-origin">
            {origin}
          </p>
        </div>
      </header>
      <main class="flex flex-1 items-center justify-center px-4 py-4">
        <p class="text-sm text-content-muted" role="status">
          Saffron is reading the wallet for this request.
        </p>
      </main>
      <footer class={footerClass}>
        {error && <Notice>{error}</Notice>}
        {/* Reject's cell, where it stays once the view loads, so it never sits under Approve. */}
        <div class="grid grid-cols-2 gap-2">
          <RejectButton loading={working} onReject={rejectRequest} />
        </div>
      </footer>
    </div>
  )
}
