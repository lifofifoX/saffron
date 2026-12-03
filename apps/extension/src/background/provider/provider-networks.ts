import {
  type CommonNetwork,
  type ProviderChain,
  ProviderError,
  providerErrorCodes,
} from '@saffron/provider'
import { buildNetwork } from '../../config/network'
import type { WalletNetwork } from '../../shared/wallet-types'
import { invalidParams } from './provider-params'

// The common methods' names for the network a build runs: mainnet, or regtest in the builds the
// tests use.
const commonNetworks: Record<WalletNetwork, CommonNetwork> = {
  mainnet: 'livenet',
  regtest: 'regtest',
}

const chains: Record<WalletNetwork, ProviderChain> = {
  mainnet: { enum: 'BITCOIN_MAINNET', name: 'Bitcoin Mainnet', network: 'livenet' },
  regtest: { enum: 'BITCOIN_REGTEST', name: 'Bitcoin Regtest', network: 'regtest' },
}

export function commonNetworkOf(network: WalletNetwork): CommonNetwork {
  return commonNetworks[network]
}

export function chainOf(network: WalletNetwork): ProviderChain {
  return chains[network]
}

// Saffron runs one network, so a site can switch only to the one it is on.
export function networkNamed(name: unknown): WalletNetwork {
  return requireOwnNetwork(name, commonNetworks[buildNetwork()], networkNameMessage('network'))
}

export function networkOfChain(chain: unknown): WalletNetwork {
  return requireOwnNetwork(chain, chains[buildNetwork()].enum, networkNameMessage('chain'))
}

export function networkNameMessage(parameter: string): string {
  return `${parameter} must be the name of a network`
}

function unsupportedNetworkError(name: string): ProviderError {
  return new ProviderError({
    code: providerErrorCodes.unsupportedNetwork,
    message: `Saffron doesn't run ${name}`,
  })
}

// The network a request names, in whichever names its API uses, must be the one Saffron runs:
// `own` is that network's name there, and `unnamed` what a request that names none is told.
export function requireOwnNetwork(asked: unknown, own: string, unnamed: string): WalletNetwork {
  if (typeof asked !== 'string' || asked === '') throw invalidParams(unnamed)

  if (asked !== own) throw unsupportedNetworkError(asked)

  return buildNetwork()
}
