import { Notice } from '@saffron/ui'
import { isMember } from '../../events/wallet-events'
import { Sheet } from '../components/sheet'
import { navigate } from '../navigation'
import { type ProposalRef, walletPath } from '../routes'
import { CheckAgain } from './check-again'
import { ProposalDetails, ProposalHead } from './proposal-details'
import { ChainPanel, Loading } from './wallet-panels'
import { keyLabelsOf, ownKeyPositions, tipOf, type WalletScope } from './wallet-scope'

type ProposalSheetProps = {
  scope: WalletScope
  proposal: ProposalRef
  pending: boolean // just posted here, so the relay may not have sent it back yet
  onClose: () => void
}

// One proposal, in the right-hand inspector drawer on desktop or centered modal on narrow screens.
export function ProposalSheet({ scope, proposal, pending, onClose }: ProposalSheetProps) {
  const { walletId, setup, log, build, chain } = scope
  const wallet = build.kind === 'built' ? build.wallet : null
  const view = chain.spending?.views.find(
    ({ proposal: shown }) => shown.txid === proposal.txid && shown.pathIndex === proposal.pathIndex,
  )
  const labelOf = wallet ? keyLabelsOf(scope, wallet) : () => ''

  return (
    <Sheet
      label="Proposal"
      heading={
        view ? (
          <ProposalHead view={view} labelOf={labelOf} />
        ) : (
          <span class="text-[15px] font-semibold">Proposal</span>
        )
      }
      tools={<CheckAgain chain={chain} />}
      onClose={onClose}
    >
      <ChainPanel scope={scope}>
        {(built, spending) => {
          if (!view) {
            if (pending || chain.checking) return <Loading />

            return <Notice tone="info">This wallet has no such proposal.</Notice>
          }

          return (
            <ProposalDetails
              view={view}
              setup={setup}
              wallet={built}
              tip={tipOf(scope, built)}
              esplora={spending.esplora}
              member={isMember(log.state, log.me)}
              mine={view.proposal.author === log.me}
              labelOf={labelOf}
              ownKeys={ownKeyPositions(scope, built)}
              post={log.post}
              broadcasted={chain.checkAgain}
              replace={() => navigate(walletPath(walletId, { kind: 'replace', proposal }))}
            />
          )
        }}
      </ChainPanel>
    </Sheet>
  )
}
