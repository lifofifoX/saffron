import {
  type ChainEndpoints,
  checkEndpointHealth,
  defaultEndpoints,
  type EndpointProblem,
  parseEndpointUrl,
} from '@saffron/chain'
import { buildNetwork, endpointsFor } from '../../config/network'
import { hasHostAccess } from '../../shared/host-access'
import { sessionKeys } from '../../shared/storage-keys'
import type { WalletNetwork } from '../../shared/wallet-types'
import { forgetSnapshots } from '../state/snapshot-store'
import { loadWalletState } from '../state/state-store'
import { removeStorage } from '../storage/extension-storage'
import { hostAccessMessage, removeUnusedHostAccess } from './host-access'
import { loadSettings, saveEndpoints } from './settings'

export type EndpointsChange = { network: WalletNetwork; endpoints: ChainEndpoints | null }

const changeListeners = new Set<() => void>()

export function onEndpointsChanged(listener: () => void): void {
  changeListeners.add(listener)
}

// Custom endpoints are saved only once both servers pass the health check.
// Null, or the built-in URLs, go back to the built-in endpoints.
export async function setEndpoints({
  network,
  endpoints,
}: EndpointsChange): Promise<{ problems: EndpointProblem[] }> {
  if (network !== buildNetwork()) throw new Error("Saffron doesn't run that network")

  const custom = endpoints ? customEndpoints(network, endpoints) : null

  if (custom) {
    if (!(await hasHostAccess(custom))) throw new Error(hostAccessMessage)

    const { problems } = await checkEndpointHealth(custom, network)

    if (problems.length > 0) return { problems }
  }

  const previous = endpointsFor(await loadSettings(), network)
  const walletIds = (await loadWalletState()).wallets.map((wallet) => wallet.id)

  await saveEndpoints(network, custom)

  const settings = await loadSettings()

  if (!sameEndpoints(previous, endpointsFor(settings, network))) {
    await forgetChainData(network, walletIds)
  }

  await removeUnusedHostAccess(settings)

  return { problems: [] }
}

function customEndpoints(network: WalletNetwork, endpoints: ChainEndpoints): ChainEndpoints | null {
  const parsed = {
    esploraUrl: parseEndpointUrl(endpoints.esploraUrl),
    ordUrl: parseEndpointUrl(endpoints.ordUrl),
  }

  return sameEndpoints(parsed, defaultEndpoints[network]) ? null : parsed
}

function sameEndpoints(first: ChainEndpoints, second: ChainEndpoints): boolean {
  return first.esploraUrl === second.esploraUrl && first.ordUrl === second.ordUrl
}

// Nothing read from the old servers is shown, or used for the new ones, once the endpoints change.
async function forgetChainData(network: WalletNetwork, walletIds: string[]): Promise<void> {
  for (const listener of changeListeners) listener()

  await forgetSnapshots(walletIds)
  await removeStorage('session', [sessionKeys.walletTotals(network), sessionKeys.addressScans])
}
