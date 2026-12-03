import { AddressText, Notice } from '@saffron/ui'
import type { PortalRecipientWarning } from '../../shared/wallet-types'
import { recipientNote } from '../format/recipient-check'

export function PortalRecipientNotice({ warning }: { warning: PortalRecipientWarning }) {
  const note = recipientNote(warning.check, warning.kind, null)
  return (
    <>
      <AddressText address={warning.recipient} />
      <Notice tone={note.tone}>
        {note.text}
        {warning.check.kind === 'lookalike' && (
          <span class="mt-2 block">
            <AddressText address={warning.check.similar} />
          </span>
        )}
      </Notice>
    </>
  )
}
