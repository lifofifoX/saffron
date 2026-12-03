import { AddressText, formatBitcoin, groupClass, Notice } from '@saffron/ui'
import type { ApprovalView } from '../../../shared/approval-types'
import { firstOutputCount, useFirstRows } from '../../hooks/first-rows'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout, Section } from './approval-layout'
import { OutputAddress } from './output-address'

type BroadcastView = Extract<ApprovalView, { kind: 'broadcast' }>

export function BroadcastApproval({
  view,
  actions,
}: {
  view: BroadcastView
  actions: ApprovalActions
}) {
  const { shown, showAll } = useFirstRows(view.outputs, view.txid, firstOutputCount)

  // The site sizes the outputs, so the warning comes before them.
  return (
    <ApprovalLayout
      origin={view.origin}
      title="Broadcast"
      approveLabel="Broadcast"
      walletId={view.walletId}
      walletName={view.walletName}
      actions={actions}
    >
      {view.spendsOwn && <Notice tone="warning">It spends coins of {view.walletName}.</Notice>}
      <Section label="Pays">
        <ul class={`flex flex-col divide-y divide-line ${groupClass}`}>
          {shown.map((output, position) => (
            <li key={`${position}-${output.address}`} class="flex flex-col gap-1 px-3 py-2.5">
              <span class="flex justify-between gap-3 text-xs">
                <span class="font-medium">{output.own ? 'This wallet' : 'Someone else'}</span>
                <span class="tabular-nums">{formatBitcoin(BigInt(output.value))} BTC</span>
              </span>
              <OutputAddress address={output.address} script={output.script} />
            </li>
          ))}
        </ul>
        {showAll}
      </Section>
      <Section label="Transaction ID">
        <p>
          <AddressText address={view.txid} testId="approval-txid" />
        </p>
      </Section>
    </ApprovalLayout>
  )
}
