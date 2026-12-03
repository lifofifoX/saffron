import { AddressText } from '@saffron/ui'
import { useEffect } from 'preact/hooks'
import type { ApprovalView } from '../../../shared/approval-types'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout, Section } from './approval-layout'
import { LoadingApproval } from './loading-approval'

type ConnectView = Extract<ApprovalView, { kind: 'connect' }>

export function ConnectApproval({
  view,
  actions,
}: {
  view: ConnectView
  actions: ApprovalActions
}) {
  // A site already connected only needed Saffron unlocked.
  useEffect(() => {
    if (view.account === null)
      actions.approve(view.walletId, { existingConnectionOnly: true }).catch(() => undefined)
  }, [view.account])

  if (view.account === null) return <LoadingApproval origin={view.origin} reject={actions.reject} />

  return (
    <ApprovalLayout
      origin={view.origin}
      title="Connect"
      approveLabel="Connect"
      walletId={view.walletId}
      actions={actions}
    >
      <p class="text-sm leading-relaxed text-content-muted">
        This site can see <span class="font-semibold text-content">{view.walletName}</span>'s
        addresses, balance and inscriptions, and ask you to sign.
      </p>
      <Section label="Address the site gets">
        <p>
          <AddressText address={view.account} testId="approval-account" />
        </p>
      </Section>
    </ApprovalLayout>
  )
}
