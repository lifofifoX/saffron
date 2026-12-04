import type { MessageType } from '@saffron/provider'
import { Badge, BitcoinIcon, groupClass, ShieldIcon } from '@saffron/ui'
import type { ApprovalView } from '../../../shared/approval-types'
import { ledgerMessageStep } from '../../format/ledger'
import { signMessagesOnLedger } from '../../ledger/ledger-device'
import type { ApprovalActions } from './approval-app'
import { CopyableAddress } from './approval-inscriptions'
import { ApprovalLayout } from './approval-layout'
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
      headerBadge="No coins move"
      approveLabel={ledger ? signOnLedgerLabel : 'Sign'}
      walletId={view.walletId}
      walletName={view.walletName}
      status={ledgerStep.step}
      actions={{ ...actions, approve }}
    >
      {messages.some((message) => !message.signer) && (
        <section class={`flex flex-col gap-1 px-3.5 py-2.5 ${groupClass}`}>
          <h2 class="text-xs font-medium text-content-muted">Signed by</h2>
          <CopyableAddress address={view.address} label="Copy address" testId="approval-address" />
        </section>
      )}
      {view.messages.map((message, position) => (
        <section key={position} class={`flex flex-col gap-2.5 px-3.5 py-3 ${groupClass}`}>
          <div class="flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2">
              {message.signer ? (
                <>
                  <span
                    class={`inline-flex ${
                      message.signer.purpose === 'ordinals' ? 'text-ordinals' : 'text-bitcoin'
                    }`}
                  >
                    {message.signer.purpose === 'ordinals' ? (
                      <ShieldIcon size={14} />
                    ) : (
                      <BitcoinIcon size={14} />
                    )}
                  </span>
                  <h2 class="text-[13px] font-medium">
                    {message.signer.purpose === 'ordinals'
                      ? 'Protected address'
                      : 'Payment identity'}
                  </h2>
                  {several && (
                    <span class="text-[11.5px] text-content-faint tabular-nums">
                      {position + 1} of {view.messages.length}
                    </span>
                  )}
                </>
              ) : (
                <h2 class="text-xs font-medium text-content-muted">
                  {several ? `Message ${position + 1} of ${view.messages.length}` : 'Message'}
                </h2>
              )}
            </div>
            <Badge>{typeLabels[message.type]}</Badge>
          </div>
          {message.signer && (
            <div class="-mt-0.5">
              <CopyableAddress
                address={message.signer.address}
                label={
                  message.signer.purpose === 'ordinals'
                    ? 'Copy protected address'
                    : 'Copy payment address'
                }
              />
            </div>
          )}
          {/* Whole, in the request's own scrolling area: a box that scrolled on its own would
              keep text off screen where Approve doesn't look. */}
          <div class="rounded-control border border-edge/70 sunk px-3 py-2.5">
            <p
              class="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed"
              data-testid="approval-message"
            >
              {message.text}
            </p>
          </div>
        </section>
      ))}
    </ApprovalLayout>
  )
}
