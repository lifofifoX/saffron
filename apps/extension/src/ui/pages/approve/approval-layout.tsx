import { Badge, Button, groupClass, LinkIcon, Notice, SaffronMark } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { footerClass } from '../../components/screen'
import { scrollToEndMessage, useReviewEnd } from '../../hooks/review-end'
import { errorMessage } from '../../stores/app'
import type { ApprovalActions } from './approval-app'
import { useApprovalPress } from './approval-press'
import { RejectButton } from './reject-button'

// Shared header chrome for ApprovalLayout and LoadingApproval so the wallet bar, badge, title line
// height and origin never shift when a request finishes loading.
export function ApprovalHeader({
  origin,
  title,
  walletName,
  headerBadge,
}: {
  origin: string
  title: string
  walletName?: string
  headerBadge?: string
}) {
  if (walletName) {
    return (
      <>
        <div class="flex h-11.5 shrink-0 items-center justify-between gap-2.5 border-b border-line px-4">
          <div class="flex min-w-0 items-center gap-2.5">
            <SaffronMark size={22} />
            <span
              class="min-w-0 truncate text-[15px] font-semibold"
              title={walletName}
              data-testid="approval-wallet"
            >
              {walletName}
            </span>
          </div>
          {headerBadge && <Badge>{headerBadge}</Badge>}
        </div>
        <header class="shrink-0 px-4 pt-3 pb-1.5">
          <h1 class="text-[17px] leading-snug font-semibold tracking-tight">{title}</h1>
          <p class="mt-0.5 break-all text-xs text-content-muted" data-testid="approval-origin">
            {origin}
          </p>
        </header>
      </>
    )
  }

  return (
    <header class="flex shrink-0 items-center gap-3 px-4 pt-4 pb-2">
      <SaffronMark size={24} />
      <div class="min-w-0">
        <h1 class="text-base font-semibold">{title}</h1>
        <p class="break-all text-xs text-content-muted" data-testid="approval-origin">
          {origin}
        </p>
      </div>
    </header>
  )
}

type ApprovalLayoutProps = {
  origin: string
  originLabel?: string // label for the origin row when portalCard is true
  title: string
  headerBadge?: string // quiet tag pinned at the right of the wallet bar
  portalCard?: boolean // the portal is the first row of a centered card review
  footerNote?: string // quiet one-line explanation above the footer buttons
  approveLabel: string | null // null for a request there is nothing to approve of
  walletId: string | null // the wallet the request is for, once the window knows it
  walletName?: string // named for a request that spends or signs with the active wallet
  problem?: string | null
  ready?: boolean // the window's own check, such as a send's recipient, is done
  status?: string | null // what approving is waiting on, such as a Ledger's pass
  actions: ApprovalActions
  children?: ComponentChildren
}

// Every request names the site that sent it, from Chrome's own record of the page, in full: a
// long name can hide the domain that owns it at its end. Approve acts while the end of the
// request is on screen.
export function ApprovalLayout({
  origin,
  originLabel = 'Portal',
  title,
  headerBadge,
  portalCard = false,
  footerNote,
  approveLabel,
  walletId,
  walletName,
  problem = null,
  ready = true,
  status = null,
  actions,
  children,
}: ApprovalLayoutProps) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reviewEnd = useReviewEnd()
  const { allowsClick, ...pressHandlers } = useApprovalPress()
  const asksToScroll = approveLabel !== null && problem === null && !working && !reviewEnd.shown

  async function run(action: () => Promise<void>) {
    setWorking(true)
    setError(null)

    try {
      await action()
    } catch (caught) {
      setError(errorMessage(caught))
      setWorking(false)
    }
  }

  return (
    <div class="flex h-full flex-col">
      {portalCard ? (
        <header class="flex grow shrink-0 flex-col px-4">
          <div class="flex grow flex-col items-center justify-center gap-3 py-[clamp(0.75rem,4.5vh,2.25rem)]">
            <div class="flex items-center gap-3 before:h-px before:w-8 before:bg-edge after:h-px after:w-8 after:bg-edge">
              <SaffronMark size={36} />
            </div>
            <h1 class="text-center text-2xl font-semibold tracking-tight">{title}</h1>
          </div>
          <dl class={`${groupClass} rounded-b-none border-b-0 px-4 pt-3.5 pb-3`}>
            <dt class="flex items-center gap-2 text-xs font-medium text-content-muted">
              <LinkIcon size={14} />
              {originLabel}
            </dt>
            <dd class="mt-1 break-all font-mono text-sm font-medium" data-testid="approval-origin">
              {origin}
            </dd>
          </dl>
        </header>
      ) : (
        <ApprovalHeader
          origin={origin}
          title={title}
          {...(walletName ? { walletName } : {})}
          {...(headerBadge ? { headerBadge } : {})}
        />
      )}
      <main
        ref={reviewEnd.area}
        class={`overflow-y-auto px-4 pb-4 ${portalCard ? 'min-h-0' : 'flex-1 pt-2'}`}
      >
        <div ref={reviewEnd.content} class="flex flex-col gap-3 break-words">
          {children}
        </div>
      </main>
      <footer class={footerClass}>
        {(status || problem || error) && (
          // However long the notices, they scroll here and leave the buttons in view.
          <div
            class="flex max-h-40 flex-col gap-2 overflow-y-auto break-words"
            data-testid="approval-notices"
          >
            {status && <Notice tone="info">{status}</Notice>}
            {problem && <Notice>{problem}</Notice>}
            {error && <Notice>{error}</Notice>}
          </div>
        )}
        {footerNote && (
          <p class="text-center text-balance text-xs text-content-muted">{footerNote}</p>
        )}
        {asksToScroll && (
          <p id="approval-scroll" class="text-center text-xs text-content-muted">
            {scrollToEndMessage('approve')}
          </p>
        )}
        <div class={approveLabel ? 'grid grid-cols-2 gap-2' : 'grid'}>
          <RejectButton
            disabled={working}
            onReject={(pauseSite) => run(() => actions.reject(pauseSite))}
          />
          {approveLabel && (
            <Button
              loading={working}
              disabled={working || !ready || problem !== null || walletId === null}
              aria-disabled={!reviewEnd.shown}
              aria-describedby={asksToScroll ? 'approval-scroll' : undefined}
              {...pressHandlers}
              onClick={(event) => {
                if (!walletId || !reviewEnd.allowsPress()) return
                if (!allowsClick(event)) {
                  if ('pointerType' in event && event.pointerType === 'mouse')
                    setError(`Move the pointer, then click ${approveLabel}.`)
                  return
                }
                run(() => actions.approve(walletId))
              }}
            >
              {approveLabel}
            </Button>
          )}
        </div>
      </footer>
    </div>
  )
}

export function Section({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <section class="flex flex-col gap-2">
      <h2 class="text-xs font-medium text-content-muted">{label}</h2>
      {children}
    </section>
  )
}
