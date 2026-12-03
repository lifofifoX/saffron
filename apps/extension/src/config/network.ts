import { type ChainEndpoints, defaultEndpoints, networkForMode } from '@saffron/chain'
import type { Settings, WalletNetwork } from '../shared/wallet-types'

// The one network this build runs.
export function buildNetwork(): WalletNetwork {
  return networkForMode(import.meta.env.MODE)
}

export function endpointsFor(settings: Settings, network: WalletNetwork): ChainEndpoints {
  return settings.endpoints[network] ?? defaultEndpoints[network]
}

// Every ord server this build reads: the built-in one, and the custom one saved in its place.
export function ordServerUrls(settings: Settings): string[] {
  const network = buildNetwork()

  return [defaultEndpoints[network].ordUrl, endpointsFor(settings, network).ordUrl]
}

// Host permissions match every port, so the pattern leaves the port out.
export function hostPattern(url: string): string {
  const { protocol, hostname } = new URL(url)

  return `${protocol}//${hostname}/*`
}

export function endpointHostPatterns(endpoints: ChainEndpoints): string[] {
  return [...new Set(Object.values(endpoints).map(hostPattern))]
}

// The inscription sandbox page's CSP, fixed at build time, frames only the built-in ord servers.
export function canFramePreviews(network: WalletNetwork, ordUrl: string): boolean {
  return ordUrl === defaultEndpoints[network].ordUrl
}
