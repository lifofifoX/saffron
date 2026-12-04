import {
  type ChainEndpoints,
  createEsploraClient,
  createOrdClient,
  type EsploraClient,
  type OrdClient,
  type TrackChainRead,
} from '@saffron/chain'
import { type BitcoinNetwork, networks } from '@saffron/core'
import { buildNetwork, endpointsFor } from '../../config/network'
import type { WalletNetwork } from '../../shared/wallet-types'
import { otherNetworkMessage } from '../state/wallet-state'
import { loadSettings } from './settings'

export type ChainClients = {
  network: BitcoinNetwork
  endpoints: ChainEndpoints
  esplora: EsploraClient
  ord: OrdClient
}

// A build reads one network's servers, so a wallet an earlier build kept for another reads none.
export async function chainClients(
  network: WalletNetwork,
  trackRead?: TrackChainRead,
): Promise<ChainClients> {
  if (network !== buildNetwork()) throw new Error(otherNetworkMessage)

  const endpoints = endpointsFor(await loadSettings(), network)

  return {
    network: networks[network],
    endpoints,
    esplora: createEsploraClient(endpoints.esploraUrl, undefined, undefined, undefined, trackRead),
    ord: createOrdClient(endpoints.ordUrl, undefined, undefined, trackRead),
  }
}

// Funding checks run several queues in parallel. If one refuses the review, stop the others
// from starting more requests and keep the site's slot until the active responses have finished.
export async function withFundingReads<T>(
  review: (track: TrackChainRead) => Promise<T>,
): Promise<T> {
  const stopped = new AbortController()
  const active = new Set<Promise<unknown>>()
  const track: TrackChainRead = async (read) => {
    stopped.signal.throwIfAborted()
    const pending = read()
    active.add(pending)
    try {
      return await pending
    } finally {
      active.delete(pending)
    }
  }

  try {
    return await review(track)
  } catch (error) {
    // Abort without reusing `error` so stopped reads never mistake it for a 404 or retryable status.
    stopped.abort()
    await Promise.allSettled(active)
    throw error
  }
}
