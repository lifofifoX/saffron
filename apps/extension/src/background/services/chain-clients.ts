import {
  type ChainEndpoints,
  createEsploraClient,
  createOrdClient,
  type EsploraClient,
  type OrdClient,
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
export async function chainClients(network: WalletNetwork): Promise<ChainClients> {
  if (network !== buildNetwork()) throw new Error(otherNetworkMessage)

  const endpoints = endpointsFor(await loadSettings(), network)

  return {
    network: networks[network],
    endpoints,
    esplora: createEsploraClient(endpoints.esploraUrl),
    ord: createOrdClient(endpoints.ordUrl),
  }
}
