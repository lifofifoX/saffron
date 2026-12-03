import { keyExpressionAt, miniscriptAccountPath, networks } from '@saffron/core'
import type { MiniscriptNetwork } from '@saffron/miniscript'

// Throwaway keys to check a policy compiles before anyone shares a real one.
export function sampleKeys(count: number, network: MiniscriptNetwork): string[] {
  const seed = crypto.getRandomValues(new Uint8Array(32))
  const bitcoinNetwork = networks[network]

  try {
    return Array.from({ length: count }, (_, account) =>
      keyExpressionAt(seed, miniscriptAccountPath(bitcoinNetwork, account), bitcoinNetwork),
    )
  } finally {
    seed.fill(0)
  }
}
