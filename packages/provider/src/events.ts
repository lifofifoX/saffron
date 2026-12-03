import type { CommonNetwork, ProviderChain } from './common'

// Each event goes only to pages of sites connected to the wallet concerned. Saffron runs one
// network, so networkChanged and chainChanged never fire: a site that listens for them still can.
export type ProviderEvents = {
  accountsChanged: (accounts: string[]) => void
  networkChanged: (network: CommonNetwork) => void
  chainChanged: (chain: ProviderChain) => void
  disconnect: () => void
}

export type ProviderEventName = keyof ProviderEvents

export const providerEventNames: readonly ProviderEventName[] = [
  'accountsChanged',
  'networkChanged',
  'chainChanged',
  'disconnect',
]
