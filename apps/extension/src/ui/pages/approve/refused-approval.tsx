import type { ApprovalView } from '../../../shared/approval-types'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout } from './approval-layout'

type RefusedView = Extract<ApprovalView, { kind: 'refused' }>

export function RefusedApproval({
  view,
  actions,
}: {
  view: RefusedView
  actions: ApprovalActions
}) {
  return (
    <ApprovalLayout
      origin={view.origin}
      title="Request refused"
      approveLabel={null}
      walletId={null}
      problem={view.problem}
      actions={actions}
    />
  )
}
