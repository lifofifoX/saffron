import {
  ArrowUpRightIcon,
  Badge,
  groupClass,
  groupRowClass,
  NumberSignIcon,
  RefreshIcon,
} from '@saffron/ui'
import { paymentsOf, proposalTag, signersOf } from '../../format/proposal-status'
import type { ProposalView } from '../../spend/proposal-views'
import { BitcoinAmount } from '../components/bitcoin-amount'
import { SignerKeyword } from '../components/keywords'
import { Link } from '../components/link'
import { walletPath } from '../routes'

type ProposalListProps = {
  walletId: string
  views: readonly ProposalView[]
  waiting: readonly ProposalView[] // those that wait on a key of this account
  labelOf: (position: number) => string
  nameOf: (position: number) => string
  ownKeys: ReadonlySet<number>
  empty: string
}

// A wallet's proposals, a row each: action icon, amount & destination, live signer keyword track,
// and status badge. Clicking any row opens the inspector drawer.
export function ProposalList({
  walletId,
  views,
  waiting,
  labelOf,
  nameOf,
  ownKeys,
  empty,
}: ProposalListProps) {
  if (views.length === 0) {
    return (
      <div class={`px-5 py-8 text-center text-[13.5px] text-content-muted ${groupClass}`}>
        {empty}
      </div>
    )
  }

  return (
    <ul class={`flex flex-col divide-y divide-line overflow-hidden ${groupClass}`}>
      {views.map((view) => (
        <ProposalRow
          key={view.proposal.id}
          view={view}
          walletId={walletId}
          waitsOnMe={waiting.includes(view)}
          labelOf={labelOf}
          nameOf={nameOf}
          ownKeys={ownKeys}
        />
      ))}
    </ul>
  )
}

type ProposalRowProps = {
  view: ProposalView
  walletId: string
  waitsOnMe: boolean
  labelOf: (position: number) => string
  nameOf: (position: number) => string
  ownKeys: ReadonlySet<number>
}

// As much of an address as fits, and its end always.
const addressTail = 8

function ProposalRow({ view, walletId, waitsOnMe, labelOf, nameOf, ownKeys }: ProposalRowProps) {
  const { proposal, signable } = view
  const payments = paymentsOf(view)
  const sent = payments.reduce((total, output) => total + output.value, 0n)
  const destination = payments[0]?.address ?? ''
  const isInscription = payments.some((output) => output.kind === 'inscription')
  const isRefresh = payments.length === 0
  const tag = proposalTag(view, waitsOnMe, labelOf)
  const signed = new Set(signersOf(view))
  const pathKeys = signable
    ? [...new Set(signable.path.signers.flatMap((group) => group.keys))]
    : []

  const iconTone = isInscription
    ? 'border-ordinals/30 bg-ordinals/12 text-ordinals'
    : waitsOnMe
      ? 'border-keyword-own-edge bg-keyword-own text-keyword-own-content'
      : view.status.kind === 'ready'
        ? 'border-success/30 bg-success/12 text-success'
        : view.status.kind === 'invalid' || view.status.kind === 'conflicted'
          ? 'border-danger/30 bg-danger/12 text-danger'
          : 'border-line bg-sub-band text-content-muted'

  return (
    <li data-testid="proposal-row" data-txid={proposal.txid}>
      <Link
        href={walletPath(walletId, {
          kind: 'proposal',
          proposal: { txid: proposal.txid, pathIndex: proposal.pathIndex },
        })}
        class={`flex flex-col gap-2.5 px-5 py-3.5 ${groupRowClass}`}
      >
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span
            aria-hidden="true"
            class={`flex size-8 shrink-0 items-center justify-center rounded-[8px] border ${iconTone}`}
          >
            {isRefresh ? (
              <RefreshIcon size={14} />
            ) : isInscription ? (
              <NumberSignIcon size={14} />
            ) : (
              <ArrowUpRightIcon size={15} />
            )}
          </span>

          <div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            {isRefresh ? (
              <>
                <span class="text-[14.5px] font-semibold text-content">Refresh</span>
                <span class="min-w-0 flex-1 text-[13px] text-content-muted">
                  back to this wallet
                </span>
              </>
            ) : (
              <>
                <BitcoinAmount sats={sent} class="text-[14.5px] font-semibold text-content" />
                <span class="flex min-w-24 flex-1 items-baseline gap-1.5 text-[12.5px] text-content-muted">
                  <span aria-hidden="true" class="text-content-faint">
                    →
                  </span>
                  <span class="flex min-w-0 font-mono">
                    <span class="truncate">{destination.slice(0, -addressTail)}</span>
                    <span class="shrink-0">{destination.slice(-addressTail)}</span>
                  </span>
                  {payments.length > 1 && <span class="shrink-0">+{payments.length - 1} more</span>}
                </span>
              </>
            )}
          </div>

          <span class="flex max-w-full shrink-0" data-testid="proposal-status">
            <Badge tone={tag.tone} title={tag.label}>
              {tag.label}
            </Badge>
          </span>
        </div>

        {pathKeys.length > 0 && (
          <div class="flex flex-wrap items-center gap-1.5 pl-11">
            {pathKeys.map((position) => (
              <SignerKeyword
                key={position}
                name={nameOf(position)}
                own={ownKeys.has(position)}
                signed={signed.has(position)}
              />
            ))}
          </div>
        )}
      </Link>
    </li>
  )
}
