import {
  Button,
  ClockIcon,
  choiceClasses,
  describeKeptCoins,
  describeOpeningCoins,
  describeOpeningEstimate,
  refreshExplanation,
  trackClass,
} from '@saffron/ui'
import { useState } from 'preact/hooks'
import { isMember } from '../../events/wallet-events'
import type { BuiltWallet } from '../../setup/wallet-setup'
import { refreshNotice } from '../../spend/refresh'
import { coinTotals, type Spending } from '../../spend/spending'
import { waitingOn } from '../../spend/wallet-summary'
import { Link, LinkButton } from '../components/link'
import { WalletBalance } from '../components/wallet-balances'
import { walletPath } from '../routes'
import { PolicyLines } from './policy-lines'
import { ProposalList } from './proposal-list'
import { filterChoices, filterProposals, type ProposalFilter } from './proposals-section'
import { BuiltPanel, OpenedLockNotice, ReadProblem } from './wallet-panels'
import { keyLabelsOf, ownKeyPositions, type WalletScope } from './wallet-scope'

const recentCount = 5
const keptReasons = 'inscriptions or the ordinals address'

export function OverviewSection({ scope }: { scope: WalletScope }) {
  return (
    <BuiltPanel scope={scope}>{(wallet) => <Overview scope={scope} wallet={wallet} />}</BuiltPanel>
  )
}

// Balance card, spend policy summary, timelock notice when due, and inline-filterable proposals.
function Overview({ scope, wallet }: { scope: WalletScope; wallet: BuiltWallet }) {
  const { walletId, log, chain } = scope
  const { spending } = chain
  const member = isMember(log.state, log.me)

  return (
    <section class="flex flex-col gap-6">
      <WalletBalance totals={spending ? coinTotals(spending) : null}>
        {spending &&
          (member ? (
            <LinkButton href={walletPath(walletId, { kind: 'new-proposal' })}>
              New proposal
            </LinkButton>
          ) : (
            <Button disabled title="Confirm one of your keys to create proposals">
              New proposal
            </Button>
          ))}
      </WalletBalance>

      <PolicyLines scope={scope} linked />

      {spending && !member && (
        <p class="text-[13px] text-content-muted" data-testid="member-needed-hint">
          Confirm a key in{' '}
          <Link
            href={walletPath(walletId, { kind: 'settings' })}
            class="font-medium text-content underline underline-offset-2"
          >
            Vault
          </Link>{' '}
          to propose and sign.
        </p>
      )}

      <ReadProblem scope={scope} />
      <OpenedLockNotice scope={scope} wallet={wallet} />
      {spending && <Proposals scope={scope} wallet={wallet} spending={spending} member={member} />}
    </section>
  )
}

type ProposalsProps = {
  scope: WalletScope
  wallet: BuiltWallet
  spending: Spending
  member: boolean
}

// Proposals waiting on this account first, then the latest of the rest, with inline filter tabs.
function Proposals({ scope, wallet, spending, member }: ProposalsProps) {
  const [filter, setFilter] = useState<ProposalFilter>('all')
  const { walletId, log } = scope
  const refresh = refreshNotice(wallet.analysis, spending.read)
  const refreshEstimate = refresh ? describeOpeningEstimate(refresh.soonest) : null
  const waiting = waitingOn(spending.views, wallet.analysis, log.state, log.me)
  const reversed = [...spending.views].reverse()
  const others = reversed.filter((view) => !waiting.includes(view))
  const defaultShown = [...waiting, ...others.slice(0, recentCount)]
  const shown = filter === 'all' ? defaultShown : filterProposals(reversed, filter)
  const ownKeys = ownKeyPositions(scope, wallet)

  return (
    <>
      {refresh && (
        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-group border border-warning/35 bg-warning/8 px-4 py-3.5 text-[13.5px]"
          data-testid="refresh-notice"
        >
          <div class="flex min-w-0 flex-1 items-start gap-2.5">
            <span class="mt-0.5 shrink-0 text-warning">
              <ClockIcon size={16} />
            </span>
            <div class="flex min-w-0 flex-col gap-0.5">
              <p class="leading-snug text-content">
                <span class="font-semibold">
                  {describeOpeningCoins(
                    refresh.value,
                    refresh.coinCount,
                    refresh.soonest,
                    spending.read.tipHeight,
                  )}
                </span>{' '}
                <span class="text-content-muted">{refreshExplanation}</span>
              </p>
              {(refreshEstimate || refresh.keptCount > 0) && (
                <p class="text-[12.5px] text-content-muted">
                  {refreshEstimate}
                  {refreshEstimate && refresh.keptCount > 0 ? ' · ' : ''}
                  {refresh.keptCount > 0 && (
                    <>
                      {describeKeptCoins(refresh.keptCount, refresh.coinCount, keptReasons)} Send
                      each inscription to the ordinals address to refresh its coin.
                    </>
                  )}
                </p>
              )}
            </div>
          </div>
          {member && refresh.keptCount < refresh.coinCount && (
            <LinkButton
              href={walletPath(walletId, { kind: 'refresh' })}
              variant="secondary"
              size="small"
            >
              Refresh
            </LinkButton>
          )}
        </div>
      )}

      <section class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <h2 class="text-[13px] font-medium text-content-muted">Proposals</h2>
            {spending.views.length > 0 && (
              <span class="font-mono text-[11.5px] text-content-faint tabular-nums">
                {spending.views.length}
              </span>
            )}
          </div>

          <div class="flex flex-wrap items-center gap-2">
            {spending.views.length > 0 && (
              <fieldset class={`inline-flex ${trackClass}`} aria-label="Filter proposals">
                {filterChoices.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={filter === option.value}
                    onClick={() => setFilter(option.value)}
                    class={`h-7 px-2.5 text-[12px] font-medium ${choiceClasses(filter === option.value)}`}
                  >
                    {option.label}
                  </button>
                ))}
              </fieldset>
            )}
            {filter === 'all' && spending.views.length > defaultShown.length && (
              <Link
                href={walletPath(walletId, { kind: 'proposals' })}
                class="text-[12.5px] font-medium text-content-muted transition-colors hover:text-content"
              >
                All {spending.views.length}
              </Link>
            )}
          </div>
        </div>

        <ProposalList
          walletId={walletId}
          views={shown}
          waiting={waiting}
          labelOf={keyLabelsOf(scope, wallet)}
          nameOf={(position) => wallet.keyNames[position] ?? ''}
          ownKeys={ownKeys}
          empty={filter === 'all' ? 'No proposals yet.' : 'No matching proposals.'}
        />
      </section>
    </>
  )
}
