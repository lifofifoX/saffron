import type { CommonRequests } from '@saffron/provider'
import { buildNetwork } from '../../config/network'
import { chainOf, commonNetworkOf, networkNamed, networkOfChain } from './provider-networks'
import { optionsOf, type ProviderHandler } from './provider-params'

type NetworkMethod = Extract<
  keyof CommonRequests,
  'getNetwork' | 'getChain' | 'switchNetwork' | 'switchChain'
>

// Saffron runs one network, so a switch to it answers at once, with no window, and a switch to
// any other is refused.
export const networkHandlers: Record<NetworkMethod, ProviderHandler> = {
  getNetwork: async () => commonNetworkOf(buildNetwork()),
  getChain: async () => chainOf(buildNetwork()),
  switchNetwork: async (_origin, params) =>
    commonNetworkOf(networkNamed(optionsOf(params).network)),
  switchChain: async (_origin, params) => chainOf(networkOfChain(optionsOf(params).chain)),
}
