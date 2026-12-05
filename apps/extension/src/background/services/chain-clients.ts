import {
  type ChainEndpoints,
  createEsploraClient,
  createOrdClient,
  type EsploraClient,
  type OrdClient,
  requestConcurrency,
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
  const waiting: { resolve: () => void; reject: (reason: unknown) => void }[] = []
  let freeDownloads = requestConcurrency
  const track: TrackChainRead = async (read) => {
    stopped.signal.throwIfAborted()
    const pending = read(stopped.signal)
    active.add(pending)
    try {
      return await pending
    } finally {
      active.delete(pending)
    }
  }

  try {
    return await review(async (read, kind) => {
      if (kind !== 'transaction-hex') return track(read)

      stopped.signal.throwIfAborted()
      if (freeDownloads > 0) freeDownloads -= 1
      else {
        await new Promise<void>((resolve, reject) => {
          waiting.push({ resolve, reject })
        })
      }
      try {
        return await track(read)
      } finally {
        const next = waiting.shift()
        if (next) next.resolve()
        else freeDownloads += 1
      }
    })
  } catch (error) {
    // Abort without reusing `error` so stopped reads never mistake it for a 404 or retryable status.
    stopped.abort()
    for (const waiter of waiting.splice(0)) waiter.reject(stopped.signal.reason)
    await Promise.allSettled(active)
    throw error
  }
}
