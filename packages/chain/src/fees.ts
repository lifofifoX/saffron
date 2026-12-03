import type { BuildNetwork } from './default-endpoints'

export type FeeOptions = {
  slow: number
  normal: number
  fast: number
  estimated: boolean
}

// Regtest's Esplora answers without estimates, so sends offer these fixed rates there. Anywhere
// else, missing estimates are an error.
const regtestFeeOptions: FeeOptions = { slow: 1, normal: 2, fast: 3, estimated: false }
const minimumOfferedRate = 1

export const noFeeEstimatesMessage = 'Esplora has no fee estimates right now. Try again later.'

export function feeOptionsOf(estimates: Record<string, number>, network: BuildNetwork): FeeOptions {
  const fast = estimates['1'] ?? estimates['2']
  const normal = estimates['3'] ?? estimates['4']
  const slow = estimates['6'] ?? estimates['12']

  if (fast === undefined || normal === undefined || slow === undefined) {
    if (network === 'regtest') return regtestFeeOptions

    throw new Error(noFeeEstimatesMessage)
  }

  return {
    slow: roundFeeRate(slow),
    normal: roundFeeRate(normal),
    fast: roundFeeRate(fast),
    estimated: true,
  }
}

// Rates offered round up to a tenth of a sat/vB.
export function roundFeeRate(rate: number): number {
  return Math.max(minimumOfferedRate, Math.ceil(rate * 10) / 10)
}
