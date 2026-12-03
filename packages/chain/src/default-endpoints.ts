// Node loads this file as it is for the portal's Vite config, so its imports name their files in
// full.
import { isTestBuild } from './build-mode.ts'
import type { ChainEndpoints } from './endpoint-health.ts'

export const defaultEndpoints = {
  mainnet: { esploraUrl: 'https://mempool.ord.net', ordUrl: 'https://node.ord.net' },
  regtest: { esploraUrl: 'http://127.0.0.1:3002', ordUrl: 'http://127.0.0.1:8080' },
} as const satisfies Record<'mainnet' | 'regtest', ChainEndpoints>

export type BuildNetwork = keyof typeof defaultEndpoints

export const buildNetworks = Object.keys(defaultEndpoints) as BuildNetwork[]

// A build runs one network: mainnet, or in the tests' builds the local regtest stack.
export function networkForMode(mode: string): BuildNetwork {
  return isTestBuild(mode) ? 'regtest' : 'mainnet'
}
