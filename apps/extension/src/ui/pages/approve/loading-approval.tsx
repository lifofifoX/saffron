import { groupClass, Notice, placeholderClass } from '@saffron/ui'
import { useState } from 'preact/hooks'
import type { ApprovalView, ApprovalViewHint } from '../../../shared/approval-types'
import { tileSizes } from '../../components/mark-tile'
import { footerClass } from '../../components/screen'
import { errorMessage } from '../../stores/app'
import { ApprovalHeader } from './approval-layout'
import { RejectButton } from './reject-button'

type ShellKind = 'listing' | 'psbt-listing' | 'listing-batch' | 'summary' | 'message' | 'generic'

type LoadingShell = {
  title: string
  badge?: string
  usesWalletBar: boolean
  body: ShellKind
}

function shellFor(
  kind: ApprovalView['kind'] | null | undefined,
  hint: ApprovalViewHint | null | undefined,
): LoadingShell {
  switch (kind) {
    case 'market-package':
      if (hint === 'listing') {
        return {
          title: 'Reviewing listing',
          badge: 'Listing',
          usesWalletBar: true,
          body: 'listing',
        }
      }
      if (hint === 'purchase') {
        return {
          title: 'Reviewing purchase',
          badge: 'Purchase',
          usesWalletBar: true,
          body: 'summary',
        }
      }
      return { title: 'Reviewing request', usesWalletBar: true, body: 'summary' }
    case 'sign-psbt':
      if (hint === 'listing' || hint === 'listing-batch') {
        return {
          title: hint === 'listing-batch' ? 'Reviewing listings' : 'Reviewing listing',
          badge: 'Listing',
          usesWalletBar: true,
          body: hint === 'listing-batch' ? hint : 'psbt-listing',
        }
      }
      return { title: 'Reviewing transaction', usesWalletBar: true, body: 'summary' }
    case 'sign-message':
      return {
        title: 'Reviewing message',
        badge: 'No coins move',
        usesWalletBar: true,
        body: 'message',
      }
    case 'broadcast':
      return { title: 'Reviewing broadcast', usesWalletBar: true, body: 'summary' }
    case 'send':
      return { title: 'Reviewing send', usesWalletBar: true, body: 'summary' }
    default:
      return { title: 'Reviewing request', usesWalletBar: false, body: 'generic' }
  }
}

// Mirrors the incoming approval shell while chain reads finish, so the wallet bar, origin and card
// layout stay in place and Reject remains immediately available in its permanent left cell.
export function LoadingApproval({
  origin,
  walletName,
  kind,
  hint,
  reject,
}: {
  origin: string
  walletName?: string
  kind?: ApprovalView['kind'] | null
  hint?: ApprovalViewHint | null
  reject: (pauseSite?: boolean) => Promise<void>
}) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const shell = shellFor(kind, hint)
  const shownWallet = shell.usesWalletBar ? walletName : undefined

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
      <ApprovalHeader
        origin={origin}
        title={shell.title}
        {...(shownWallet ? { walletName: shownWallet } : {})}
        {...(shownWallet && shell.badge ? { headerBadge: shell.badge } : {})}
      />
      <main class="flex-1 overflow-y-auto px-4 pt-2 pb-4">
        <div class="flex flex-col gap-3" role="status" data-testid="approval-loading">
          <span class="sr-only">Saffron is reading the wallet for this request.</span>
          <LoadingBody body={shell.body} />
        </div>
      </main>
      <footer class={footerClass}>
        {error && <Notice>{error}</Notice>}
        {/* Reject stays in its permanent left cell; the right cell holds a quiet button silhouette. */}
        <div class="grid grid-cols-2 gap-2">
          <RejectButton loading={working} onReject={rejectRequest} />
          <span aria-hidden="true" class="block h-10 rounded-full bg-accent-soft" />
        </div>
      </footer>
    </div>
  )
}

function LoadingBody({ body }: { body: ShellKind }) {
  if (body === 'listing' || body === 'psbt-listing' || body === 'listing-batch') {
    const payout = (
      <div class={groupClass} aria-hidden="true" data-loading-section="payout">
        <div class="px-3.5 py-3">
          <span class={`h-3.5 w-20 ${placeholderClass}`} />
          <span class={`mt-2 h-6.5 w-36 ${placeholderClass}`} />
        </div>
        <div class="flex flex-col gap-1.5 rounded-b-[calc(var(--saffron-radius-group)-1px)] border-t border-line balance-parts px-3.5 py-2.5">
          <span class={`h-3.5 w-24 ${placeholderClass}`} />
          <span class={`h-3.5 w-full ${placeholderClass}`} />
        </div>
      </div>
    )
    const asset = (
      <div class="flex flex-col gap-2" aria-hidden="true" data-loading-section="asset">
        <span class={`h-3.5 w-18 ${placeholderClass}`} />
        <div class={`flex flex-col gap-2.5 px-3.5 py-3 ${groupClass}`}>
          <div class="flex items-center gap-2.5">
            <span class={`${tileSizes.heading.box} shrink-0 ${placeholderClass}`} />
            <div class="flex min-w-0 flex-1 flex-col gap-1.5">
              <span class={`h-4 w-28 ${placeholderClass}`} />
              <span class={`h-3 w-16 ${placeholderClass}`} />
            </div>
          </div>
          <div class="flex flex-col gap-1">
            <span class={`h-3 w-full ${placeholderClass}`} />
            <span class={`h-3 w-3/5 ${placeholderClass}`} />
          </div>
        </div>
      </div>
    )

    if (body !== 'listing') {
      return (
        <>
          {body === 'listing-batch' && <SummaryRows />}
          {asset}
          <div class="flex flex-col gap-2" aria-hidden="true" data-loading-section="payout">
            <span class={`h-3.5 w-10 ${placeholderClass}`} />
            <div class={`flex flex-col gap-1.5 px-3.5 py-3 ${groupClass}`}>
              <span class={`h-4 w-28 ${placeholderClass}`} />
              <span class={`h-3.5 w-full ${placeholderClass}`} />
            </div>
          </div>
        </>
      )
    }

    return (
      <>
        {payout}
        {asset}
      </>
    )
  }

  if (body === 'summary') {
    return (
      <>
        <div class={groupClass} aria-hidden="true">
          <div class="px-3.5 py-3">
            <span class={`h-3.5 w-24 ${placeholderClass}`} />
            <span class={`mt-2 h-6.5 w-36 ${placeholderClass}`} />
          </div>
          <div class="flex items-center justify-between gap-3 rounded-b-[calc(var(--saffron-radius-group)-1px)] border-t border-line balance-parts px-3.5 py-2.5">
            <span class={`h-3.5 w-20 ${placeholderClass}`} />
            <span class={`h-3.5 w-28 ${placeholderClass}`} />
          </div>
        </div>
        <SummaryRows />
      </>
    )
  }

  if (body === 'message') {
    return (
      <div class={`flex flex-col gap-2.5 px-3.5 py-3 ${groupClass}`} aria-hidden="true">
        <div class="flex items-center justify-between gap-2">
          <span class={`h-4 w-28 ${placeholderClass}`} />
          <span class={`h-5 w-14 ${placeholderClass}`} />
        </div>
        <div class="flex flex-col gap-1.5 rounded-control border border-edge/70 sunk px-3 py-2.5">
          <span class={`h-3.5 w-4/5 ${placeholderClass}`} />
          <span class={`h-3.5 w-full ${placeholderClass}`} />
          <span class={`h-3.5 w-3/5 ${placeholderClass}`} />
        </div>
      </div>
    )
  }

  return (
    <div class={`flex flex-col gap-2.5 px-3.5 py-3.5 ${groupClass}`} aria-hidden="true">
      <span class={`h-4 w-3/5 ${placeholderClass}`} />
      <span class={`h-3.5 w-full ${placeholderClass}`} />
      <span class={`h-3.5 w-4/5 ${placeholderClass}`} />
    </div>
  )
}

function SummaryRows() {
  return (
    <div class="flex flex-col gap-2" aria-hidden="true" data-loading-section="summary">
      <span class={`h-3.5 w-20 ${placeholderClass}`} />
      <div class={`flex flex-col divide-y divide-line ${groupClass}`}>
        {[0, 1].map((row) => (
          <div key={row} class="flex flex-col gap-1.5 px-3.5 py-3">
            <div class="flex items-center justify-between gap-3">
              <span class={`h-3.5 w-28 ${placeholderClass}`} />
              <span class={`h-3.5 w-20 ${placeholderClass}`} />
            </div>
            <span class={`h-3 w-4/5 ${placeholderClass}`} />
          </div>
        ))}
      </div>
    </div>
  )
}
