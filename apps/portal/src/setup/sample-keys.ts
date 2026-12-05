import { keyExpressionAt, miniscriptAccountPath, networks } from '@saffron/core'
import type { MiniscriptNetwork } from '@saffron/miniscript'

const cachedByNetwork = new Map<MiniscriptNetwork, string[]>()

// Throwaway keys to check a policy compiles before anyone shares a real one. Cached per network
// for the page lifetime so policy previews skip repeat seed generation and hit the compile cache.
export function sampleKeys(count: number, network: MiniscriptNetwork): string[] {
  let cached = cachedByNetwork.get(network)

  if (!cached) {
    cached = []
    cachedByNetwork.set(network, cached)
  }

  if (cached.length < count) {
    const seed = crypto.getRandomValues(new Uint8Array(32))
    const bitcoinNetwork = networks[network]

    try {
      for (let account = cached.length; account < count; account += 1) {
        cached.push(
          keyExpressionAt(seed, miniscriptAccountPath(bitcoinNetwork, account), bitcoinNetwork),
        )
      }
    } finally {
      seed.fill(0)
    }
  }

  return cached.slice(0, count)
}
