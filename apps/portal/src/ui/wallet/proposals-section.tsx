import { Button, ChoiceRow } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { isMember } from '../../events/wallet-events'
import type { ProposalView } from '../../spend/proposal-views'
import { waitingOn } from '../../spend/wallet-summary'
import { LinkButton } from '../components/link'
import { walletPath } from '../routes'
import { ProposalList } from './proposal-list'
import { ChainPanel } from './wallet-panels'
import { keyLabelsOf, ownKeyPositions, type WalletScope } from './wallet-scope'

export type ProposalFilter = 'all' | 'needs-signature' | 'ready' | 'history'

// The ways to narrow a wallet's proposals, on its Proposals tab and over the Overview's list.
export const filterChoices: { value: ProposalFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'needs-signature', label: 'Needs signature' },
  { value: 'ready', label: 'Ready' },
  { value: 'history', label: 'History' },
]

// Every proposal of the wallet, newest first, and the ways to narrow them.
export function ProposalsSection({ scope }: { scope: WalletScope }) {
  const [filter, setFilter] = useState<ProposalFilter>('all')
  const { walletId, log } = scope
  const member = isMember(log.state, log.me)

  return (
    <ChainPanel scope={scope}>
      {(wallet, spending) => {
        const all = [...spending.views].reverse()
        const ownKeys = ownKeyPositions(scope, wallet)

        return (
          <div class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              {all.length > 0 ? (
                <ChoiceRow choices={filterChoices} selected={filter} onSelect={setFilter} />
              ) : (
                <span />
              )}
              {member ? (
                <LinkButton href={walletPath(walletId, { kind: 'new-proposal' })} size="small">
                  New proposal
                </LinkButton>
              ) : (
                <Button size="small" disabled title="Confirm one of your keys to create proposals">
                  New proposal
                </Button>
              )}
            </div>
            <ProposalList
              walletId={walletId}
              views={filterProposals(all, filter)}
              waiting={waitingOn(spending.views, wallet.analysis, log.state, log.me)}
              labelOf={keyLabelsOf(scope, wallet)}
              nameOf={(position) => wallet.keyNames[position] ?? ''}
              ownKeys={ownKeys}
              empty={filter === 'all' ? 'No proposals yet.' : 'No matching proposals.'}
            />
          </div>
        )
      }}
    </ChainPanel>
  )
}

export function filterProposals<View extends Pick<ProposalView, 'status'>>(
  views: readonly View[],
  filter: ProposalFilter,
): View[] {
  switch (filter) {
    case 'all':
      return [...views]
    case 'needs-signature':
      return views.filter((view) => view.status.kind === 'collecting')
    case 'ready':
      return views.filter((view) => view.status.kind === 'ready')
    case 'history':
      return views.filter(
        (view) =>
          view.status.kind === 'confirmed' ||
          view.status.kind === 'mempool' ||
          view.status.kind === 'replaced' ||
          view.status.kind === 'cancelled' ||
          view.status.kind === 'conflicted' ||
          view.status.kind === 'invalid',
      )
  }
}
