import type { ChainTip } from '@saffron/core'
import {
  ChevronRightIcon,
  describeSecrets,
  groupClass,
  type SpendConditions,
  spendConditionsOf,
  spendPathRow,
} from '@saffron/ui'
import { Fragment } from 'preact'
import { QuorumTag, SignerKeyword } from '../components/keywords'
import { Link } from '../components/link'
import { usePolicyPreview } from '../components/policy-preview'
import { walletPath } from '../routes'
import { ownKeyPositions, tipOf, type WalletScope } from './wallet-scope'

// The page the lines open, named where there are no lines to open it: the policy doesn't read yet.
export const settingsTitle = 'Vault'

type Policy = {
  paths: SpendConditions[]
  nameOf: (position: number) => string
  isOwn: (position: number) => boolean
  tip: ChainTip | null
}

// Who can spend and when, rendered as scannable spend path rows with signer keywords highlighted
// and exact consensus timing shown before approximate wall-clock subtext. Clicking opens Vault
// (keys, policy, backup) once setup finishes.
export function PolicyLines({ scope, linked }: { scope: WalletScope; linked: boolean }) {
  const policy = usePolicy(scope)

  if (!policy || policy.paths.length === 0) {
    if (!linked) return null

    return (
      <Link
        href={walletPath(scope.walletId, { kind: 'settings' })}
        class={`flex items-center justify-between gap-3 px-4 py-3 text-[13.5px] text-content-muted transition-colors hover:border-edge-strong hover:text-content ${groupClass}`}
      >
        <span class="font-medium">Keys, policy and backup</span>
        <ChevronRightIcon size={15} />
      </Link>
    )
  }

  const content = (
    <div class="flex min-w-0 flex-1 flex-col divide-y divide-line" data-testid="policy-lines">
      {policy.paths.map((path, index) => {
        const row = spendPathRow(path, policy.nameOf, policy.tip)
        const secrets = describeSecrets(path.hashLocks)

        return (
          <div
            key={index}
            class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
          >
            <div class="flex min-w-0 flex-wrap items-center gap-1.5">
              {path.signers.map((group, groupIndex) => (
                <Fragment key={groupIndex}>
                  {groupIndex > 0 && <span class="px-0.5 text-xs text-content-faint">+</span>}
                  <SignerGroup
                    threshold={group.threshold}
                    keys={group.keys}
                    nameOf={policy.nameOf}
                    isOwn={policy.isOwn}
                  />
                </Fragment>
              ))}
              {secrets && <span class="text-[12.5px] text-content-muted">{secrets}</span>}
            </div>

            <div class="flex shrink-0 flex-col items-end text-right">
              <span
                class={[
                  'text-[12.5px] font-medium tabular-nums',
                  row.when ? 'text-accent-strong' : 'text-content-muted',
                ].join(' ')}
              >
                {row.when ?? 'Any time'}
              </span>
              {row.estimate && <span class="text-[11.5px] text-content-faint">{row.estimate}</span>}
            </div>
          </div>
        )
      })}
    </div>
  )

  if (!linked) {
    return (
      <section aria-label="Spend policy" class={`overflow-hidden ${groupClass}`}>
        {content}
      </section>
    )
  }

  return (
    <Link
      href={walletPath(scope.walletId, { kind: 'settings' })}
      class={`group block overflow-hidden transition-colors hover:border-edge-strong ${groupClass}`}
    >
      <div class="flex items-center justify-between border-b border-line bg-sub-band px-4 py-2">
        <span class="text-[11.5px] font-medium tracking-wider text-content-faint uppercase">
          Spend policy
        </span>
        <span class="flex items-center gap-1 text-[12px] font-medium text-content-muted transition-colors group-hover:text-content">
          <span>Keys & backup</span>
          <ChevronRightIcon size={13} />
        </span>
      </div>
      {content}
    </Link>
  )
}

type SignerGroupProps = {
  threshold: number
  keys: readonly number[]
  nameOf: (position: number) => string
  isOwn: (position: number) => boolean
}

function SignerGroup({ threshold, keys, nameOf, isOwn }: SignerGroupProps) {
  return (
    <>
      {keys.length > 1 && (
        <>
          <QuorumTag>
            {threshold === keys.length ? `All ${keys.length}` : `Any ${threshold} of`}
          </QuorumTag>
          <span class="sr-only"> </span>
        </>
      )}
      {keys.map((position, index) => (
        <Fragment key={position}>
          {index > 0 && <span class="sr-only">, </span>}
          <SignerKeyword name={nameOf(position)} own={isOwn(position)} />
        </Fragment>
      ))}
    </>
  )
}

function usePolicy(scope: WalletScope): Policy | null {
  const { setup, labels, memberSlots, build } = scope
  const wallet = build.kind === 'built' ? build.wallet : null
  const { shown } = usePolicyPreview(
    wallet ? null : { text: setup.text, context: setup.context, network: setup.network, labels },
  )

  if (wallet) {
    const own = ownKeyPositions(scope, wallet)

    return {
      paths: wallet.analysis.paths.map(spendConditionsOf),
      nameOf: (position) => wallet.keyNames[position] ?? '',
      isOwn: (position) => own.has(position),
      tip: tipOf(scope, wallet),
    }
  }

  if (shown?.kind !== 'ready') return null

  const { paths, labelOf } = shown.preview
  const ownNames = new Set(memberSlots.map((slot) => labels[slot]))

  return {
    paths,
    nameOf: labelOf,
    isOwn: (position) => ownNames.has(labelOf(position)),
    tip: null,
  }
}
