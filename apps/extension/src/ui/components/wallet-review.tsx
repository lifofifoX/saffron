import { AddressText, groupClass, Notice } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import type { ApprovalKey, WalletReview } from '../../shared/approval-types'
import {
  describeHeldPaths,
  describeSoloKeys,
  describeWalletPath,
  keyNameOf,
} from '../format/wallet-path'

type WalletReviewSectionsProps = Pick<
  WalletReview,
  'keys' | 'heldKeys' | 'paths' | 'heldPaths' | 'soloKeys' | 'addresses'
> & {
  owner: { name: string; keys: readonly number[] } | null // the seed the wallet is added under
  compareLabel: string // who the two addresses are checked with
}

// What a wallet to add is, the same wherever the user checks one: which keys Saffron doesn't hold
// spend alone and what this Saffron completes alone, before the keys and paths, whose number
// whoever wrote the wallet picks; then its keys, the seed's own marked, who can spend with the keys
// Saffron holds marked there too, and the two addresses every cosigner compares.
export function WalletReviewSections({
  keys,
  heldKeys,
  paths,
  heldPaths,
  soloKeys,
  addresses,
  owner,
  compareLabel,
}: WalletReviewSectionsProps) {
  return (
    <>
      {soloKeys.length > 0 && (
        <Notice tone="warning">
          <span data-testid="review-solo-keys">
            {describeSoloKeys(soloKeys, (position) => keyNameOf(keys, position))}
          </span>
        </Notice>
      )}
      {heldPaths.length > 0 && (
        <Notice tone="warning">
          {describeHeldPaths(
            heldPaths.flatMap((index) => {
              const path = paths[index]

              return path ? [describeWalletPath(path, keys, heldKeys)] : []
            }),
          )}
        </Notice>
      )}
      <ReviewSection label="Keys">
        <ul class={`flex flex-col divide-y divide-line ${groupClass}`}>
          {keys.map((key) => (
            <KeyRow key={key.position} walletKey={key} owner={owner} />
          ))}
        </ul>
      </ReviewSection>
      <ReviewSection label="Who can spend">
        <ul class="flex flex-col gap-1.5 text-sm" data-testid="approval-paths">
          {paths.map((path) => {
            const description = describeWalletPath(path, keys, heldKeys)

            return <li key={description}>{description}</li>
          })}
        </ul>
      </ReviewSection>
      <ReviewSection label={compareLabel}>
        <dl class={`flex flex-col gap-3 px-3 py-3 ${groupClass}`}>
          <div class="flex flex-col gap-1">
            <dt class="text-xs text-content-muted">Protected address, receive index 0</dt>
            <dd>
              <AddressText address={addresses.ordinals} testId="approval-ordinals-address" />
            </dd>
          </div>
          <div class="flex flex-col gap-1">
            <dt class="text-xs text-content-muted">First bitcoin address, receive index 1</dt>
            <dd>
              <AddressText address={addresses.payment} testId="approval-payment-address" />
            </dd>
          </div>
        </dl>
      </ReviewSection>
    </>
  )
}

type KeyRowProps = { walletKey: ApprovalKey; owner: WalletReviewSectionsProps['owner'] }

function KeyRow({ walletKey, owner }: KeyRowProps) {
  return (
    <li class="flex flex-col gap-1 px-3 py-2.5" data-testid="review-key">
      <span class="text-xs font-medium">
        {walletKey.name}
        {owner?.keys.includes(walletKey.position) && (
          <span class="text-accent-strong"> · {owner.name}</span>
        )}
      </span>
      <span class="font-mono text-[11px] leading-relaxed break-all text-content-muted">
        {walletKey.expression}
      </span>
    </li>
  )
}

function ReviewSection({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <section class="flex flex-col gap-2">
      <h2 class="text-xs font-medium text-content-muted">{label}</h2>
      {children}
    </section>
  )
}
