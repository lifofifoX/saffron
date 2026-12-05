import {
  createEsploraClient,
  createOrdClient,
  type EsploraClient,
  type FeeOptions,
  feeOptionsOf,
} from '@saffron/chain'
import { balancesOf, type CoinBalances, checkFeeOptions, sumValues } from '@saffron/core'
import type { MiniscriptNetwork, WalletAnalysis } from '@saffron/miniscript'
import { esploraUrl, ordUrl } from '../config'
import type { Proposal } from '../events/proposals'
import { type DraftContext, freeCoins } from './new-proposal'
import { type ProposalView, viewProposals } from './proposal-views'
import { type ChainReaders, readWallet, type WalletRead } from './wallet-read'

export type Spending = {
  read: WalletRead
  views: ProposalView[]
  fees: FeeOptions
  esplora: EsploraClient
}

export type PathChoice = { pathIndex: number; ready: bigint }

export type CoinTotals = CoinBalances & { coinCount: number; inscriptionCount: number }

// Spending as of the latest call, or null when a later call has started.
export type LoadSpending = (
  proposals: readonly Proposal[],
  attempt: number,
) => Promise<Spending | null>

type ChainRead = Omit<Spending, 'views'>

// The wallet is read again for a new proposal, which may spend coins the last read didn't have,
// and on Check again. Signatures and cancels change only how proposals read, so they are viewed
// again against the same read. One load runs at a time: calls coming meanwhile wait for it, and
// only the latest runs, so a burst of events costs at most two reads and two views.
export function spendingLoader(
  analysis: WalletAnalysis,
  network: MiniscriptNetwork,
  readers: ChainReaders = {
    esplora: createEsploraClient(esploraUrl(network)),
    ord: createOrdClient(ordUrl(network)),
  },
): LoadSpending {
  let last: { key: string; chain: Promise<ChainRead> } | null = null
  let running: Promise<unknown> = Promise.resolve()
  let latestCall = 0

  return (proposals, attempt) => {
    const call = ++latestCall
    const load = running
      .catch(() => undefined)
      .then(async () => {
        if (call !== latestCall) return null

        const key = JSON.stringify([attempt, proposals.map((proposal) => proposal.id)])

        if (last?.key !== key) last = { key, chain: readChain(analysis, network, readers) }

        const chain = await last.chain

        if (call !== latestCall) return null

        const views = await viewProposals(proposals, {
          analysis,
          network,
          read: chain.read,
          esplora: chain.esplora,
          ord: readers.ord,
        })

        return call === latestCall ? { ...chain, views } : null
      })

    running = load

    return load
  }
}

async function readChain(
  analysis: WalletAnalysis,
  network: MiniscriptNetwork,
  readers: ChainReaders,
): Promise<ChainRead> {
  // The fee estimates are asked for while the wallet is read and awaited after it, so what the
  // read throws still comes first, and a failed ask stays handled until then.
  const estimates = readers.esplora.feeEstimates()

  estimates.catch(() => undefined)

  const read = await readWallet(analysis, network, readers)
  const fees = feeOptionsOf(await estimates, network)

  checkFeeOptions(fees)

  return { read, fees, esplora: readers.esplora }
}

export function coinTotals({ read }: Pick<Spending, 'read'>): CoinTotals {
  return {
    ...balancesOf(read.coins, { lockedOutpoints: new Set<string>() }),
    coinCount: read.coins.length,
    inscriptionCount: read.coins.reduce((count, coin) => count + coin.inscriptionCount, 0),
  }
}

// What each path can spend now, leaving out coins that open proposals hold, and the ones locked
// in the wallet a draft came from.
export function pathChoices(
  context: Pick<DraftContext, 'analysis' | 'read' | 'views' | 'lockedOutpoints'>,
  feeRate: number,
): PathChoice[] {
  return context.analysis.signablePaths.map((pathIndex) => ({
    pathIndex,
    ready: sumValues(freeCoins(context, pathIndex, feeRate, null)),
  }))
}
