import { CopyButton, groupClass, LockIcon, Notice } from '@saffron/ui'
import { inviteLink } from '../../events/invite-link'
import { InfoRow } from '../components/info-row'
import { KeySlot } from '../components/key-slot'
import type { WalletScope } from './wallet-scope'

// Who holds the wallet: each slot's key, and the private link for cosigners to open it here.
export function KeysSection({ scope }: { scope: WalletScope }) {
  const { slots } = scope.log.state
  const openSlots = slots.some((slot) => slot === null)

  return (
    <div class="flex flex-col divide-y divide-line">
      <InfoRow label="Keys">
        <KeySlots scope={scope} />
        {openSlots && <p class="text-xs text-content-muted">{openSlotsHint}</p>}
      </InfoRow>

      <InfoRow label="Invite link">
        <InviteLink
          secret={scope.secret}
          hint={
            openSlots
              ? undefined
              : 'Private link for cosigners to open this wallet here and cosign.'
          }
        />
      </InfoRow>
    </div>
  )
}

export const openSlotsHint = "Anyone with the link can add a key. Added keys can't change."

// The link a cosigner joins with, and why it is sent privately.
export function InviteLink({
  secret,
  hint = 'Send privately — anyone with this link can add a key and join.',
}: {
  secret: string
  hint?: string | undefined
}) {
  const link = inviteLink(secret)

  return (
    <div class="flex flex-col gap-1.5">
      <div class="sunk flex min-w-0 items-center gap-2.5 rounded-control border border-line py-1.5 pr-1.5 pl-3">
        <span class="shrink-0 text-content-faint" aria-hidden="true">
          <LockIcon size={13} />
        </span>
        <code
          data-testid="invite-link"
          class="min-w-0 flex-1 truncate font-mono text-xs text-content-muted"
        >
          {link}
        </code>
        <CopyButton value={link} label="Copy link" variant="secondary" size="small" />
      </div>
      <p class="text-xs text-content-muted">{hint}</p>
    </div>
  )
}

// Each slot of the policy, and the key in it.
export function KeySlots({ scope }: { scope: WalletScope }) {
  const { setup, log, labels, memberSlots, build } = scope
  const { slots, names } = log.state
  const wallet = build.kind === 'built' ? build.wallet : null
  const filledSlots = slots.flatMap((slot, position) =>
    slot ? [{ label: labels[position] ?? '', key: slot.key }] : [],
  )

  return (
    <>
      <ul class={`flex flex-col divide-y divide-line overflow-hidden ${groupClass}`}>
        {slots.map((slot, position) => (
          <KeySlot
            key={position}
            label={labels[position] ?? ''}
            name={names[position] ?? ''}
            member={memberSlots.length > 0}
            provenByMe={memberSlots.includes(position)}
            slot={position}
            walletName={setup.name}
            wallet={wallet}
            filled={slot}
            filledSlots={filledSlots}
            addedHere={log.addedHere.get(position) ?? null}
            network={setup.network}
            statementFor={log.statementFor}
            post={log.post}
          />
        ))}
      </ul>
      {log.skipped > 0 && (
        <Notice tone="info">
          Skipped{' '}
          {log.skipped === 1 ? 'one unreadable message' : `${log.skipped} unreadable messages`}.
        </Notice>
      )}
    </>
  )
}
