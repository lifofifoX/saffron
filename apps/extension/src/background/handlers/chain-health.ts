import { checkEndpointHealth } from '@saffron/chain'
import { endpointsFor } from '../../config/network'
import type { ChainHealthResult } from '../../messaging/operations'
import { loadSettings } from '../services/settings'

export async function handleChainHealth(): Promise<ChainHealthResult> {
  const settings = await loadSettings()
  const health = await checkEndpointHealth(
    endpointsFor(settings, settings.network),
    settings.network,
  )

  return { network: settings.network, ...health }
}
