import { isCount, nextAddressScanRange } from '@saffron/core'
import type { AddressScanState, ChainScanState } from './wallet-types'

// A recheck can end at a different index on each path. It never goes past a checked index.
export function addressScanRanges(state: AddressScanState, recheckFrom: number | null) {
  const range = (chain: ChainScanState) => {
    if (recheckFrom === null) return chain.next
    if (!isCount(recheckFrom)) return null
    return nextAddressScanRange(
      recheckFrom - 1,
      state.batchSize,
      Math.min(chain.scannedThrough, state.maximumIndex),
    )
  }

  return {
    receive: range(state.chains.receive),
    change: range(state.chains.change),
    ordinals: range(state.chains.ordinals),
  }
}
