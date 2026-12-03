import { KeyIcon, ShieldIcon } from '@saffron/ui'
import type { ApprovalView } from '../../../shared/approval-types'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout } from './approval-layout'

type ProofView = Extract<ApprovalView, { kind: 'miniscript-proof' }>

export function KeyProofApproval({ view, actions }: { view: ProofView; actions: ApprovalActions }) {
  return (
    <ApprovalLayout
      origin={view.origin}
      title="Confirm you hold a key"
      portalCard
      footerNote="Proves to cosigners at this portal that you hold this key so you can propose and cancel."
      approveLabel="Confirm"
      walletId={view.seed?.walletId ?? null}
      problem={view.problem}
      actions={actions}
    >
      <div class="rounded-b-group border-x border-b border-edge bg-group px-4">
        <section class="border-t border-edge py-3">
          <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h2 class="flex items-center gap-2 text-xs font-medium text-content-muted">
              <KeyIcon size={14} />
              Key
            </h2>
            <div class="flex items-center gap-2 text-xs">
              {view.seed && <span class="font-medium text-content">{view.seed.name}</span>}
              <span class="rounded-md bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent-soft-content tabular-nums">
                Slot {view.slot}
              </span>
            </div>
          </div>
          <div class="mt-2 rounded-control border border-edge/70 sunk px-2.5 py-2">
            <p
              class="font-mono text-[11.5px] leading-relaxed break-all text-content-muted"
              data-testid="approval-key"
            >
              {view.key}
            </p>
          </div>
        </section>
        <section class="border-t border-edge py-3">
          <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h2 class="flex items-center gap-2 text-xs font-medium text-content-muted">
              <ShieldIcon size={14} />
              Signed statement
            </h2>
            <span class="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] font-medium text-content-muted">
              No coins move
            </span>
          </div>
          <div class="mt-2 rounded-control border border-edge/70 sunk px-2.5 py-2">
            <p
              class="font-mono text-[11.5px] leading-relaxed break-all whitespace-pre-wrap text-content-muted"
              data-testid="approval-statement"
            >
              {view.statement}
            </p>
          </div>
        </section>
      </div>
    </ApprovalLayout>
  )
}
