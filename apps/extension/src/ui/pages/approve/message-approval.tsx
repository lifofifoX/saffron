import type { MessageType } from '@saffron/provider'
import { AddressText, groupClass } from '@saffron/ui'
import type { ApprovalView } from '../../../shared/approval-types'
import { ledgerMessageStep } from '../../format/ledger'
import { signMessagesOnLedger } from '../../ledger/ledger-device'
import type { ApprovalActions } from './approval-app'
import { ApprovalLayout, Section } from './approval-layout'
import { signOnLedgerLabel, useLedgerStep } from './ledger-step'

type MessageView = Extract<ApprovalView, { kind: 'sign-message' }>

const typeLabels: Record<MessageType, string> = {
  ecdsa: 'Legacy (ECDSA)',
  'bip322-simple': 'BIP322',
}

export function MessageApproval({
  view,
  actions,
}: {
  view: MessageView
  actions: ApprovalActions
}) {
  const ledgerStep = useLedgerStep()
  const several = view.messages.length > 1
  const { ledger, messages } = view

  async function approve(walletId: string) {
    const signatures = ledger
      ? await ledgerStep.signing((show) =>
          signMessagesOnLedger(
            ledger,
            messages.map(({ text }) => text),
            (position) => show(ledgerMessageStep(position, messages.length)),
          ),
        )
      : null

    await actions.approve(walletId, { ledger: signatures })
  }

  return (
    <ApprovalLayout
      origin={view.origin}
      title={several ? `Sign ${view.messages.length} messages` : 'Sign message'}
      approveLabel={ledger ? signOnLedgerLabel : 'Sign'}
      walletId={view.walletId}
      walletName={view.walletName}
      status={ledgerStep.step}
      actions={{ ...actions, approve }}
    >
      {!messages.some((message) => message.signer) && (
        <Section label="Signed by">
          <p>
            <AddressText address={view.address} testId="approval-address" />
          </p>
        </Section>
      )}
      {view.messages.map((message, position) => (
        <Section key={position} label={several ? `Message ${position + 1}` : 'Message'}>
          {message.signer && (
            <p class="text-xs">
              {message.signer.purpose === 'ordinals' ? 'Protected address' : 'Payment identity'}{' '}
              <AddressText address={message.signer.address} />
            </p>
          )}
          {/* Whole, in the request's own scrolling area: a box that scrolled on its own would
              keep text off screen where Approve doesn't look. */}
          <p
            class={`whitespace-pre-wrap break-words p-3 text-sm ${groupClass}`}
            data-testid="approval-message"
          >
            {message.text}
          </p>
          <p class="text-xs text-content-muted">{typeLabels[message.type]}</p>
        </Section>
      ))}
    </ApprovalLayout>
  )
}
