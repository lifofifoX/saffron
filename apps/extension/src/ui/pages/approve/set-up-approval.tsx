import { ShieldIcon, WalletIcon } from '@saffron/ui'
import type { ApprovalView } from '../../../shared/approval-types'
import { sharedWalletDisclosure } from '../../../shared/portal-sharing'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout } from './approval-layout'

type SetUpView = Extract<ApprovalView, { kind: 'portal-set-up' }>

export function SetUpApproval({ view, actions }: { view: SetUpView; actions: ApprovalActions }) {
  return (
    <ApprovalLayout
      origin={view.origin}
      title="Share wallet in portal"
      portalCard
      footerNote="Cosigners can coordinate proposals and signatures here. No coins move."
      approveLabel="Share in portal"
      walletId={view.wallet?.walletId ?? null}
      problem={view.problem}
      actions={actions}
    >
      <div class="rounded-b-group border-x border-b border-edge bg-group px-4">
        <dl>
          {view.wallet && (
            <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-edge py-3">
              <dt class="flex items-center gap-2 text-xs font-medium text-content-muted">
                <WalletIcon size={14} />
                Miniscript wallet
              </dt>
              <dd
                class="ml-auto min-w-0 text-right text-sm font-semibold [overflow-wrap:anywhere]"
                data-testid="approval-wallet-name"
              >
                {view.wallet.name}
              </dd>
            </div>
          )}
          <div class="border-t border-edge py-3">
            <dt class="flex items-center gap-2 text-xs font-medium text-content-muted">
              <ShieldIcon size={14} />
              What this shares
            </dt>
            <dd
              class="mt-1.5 text-xs leading-relaxed text-content-muted"
              data-testid="set-up-disclosure"
            >
              {sharedWalletDisclosure}
            </dd>
          </div>
        </dl>
      </div>
    </ApprovalLayout>
  )
}
