import type { FeeOptions } from '@saffron/chain'
import {
  feeRateRange,
  isValidFeeRate,
  maximumFeeRate,
  minimumFeeRate,
  relayFeeRate,
} from '@saffron/core'
import { formatFeeRate } from '@saffron/ui'
import { parseFeeRate } from './fee-rate'

export type BumpPreset = { label: string; rate: number }

// Matches core's 0.001 sat/vB rate resolution so a rate accepted here strictly outbids the stuck
// transaction when building a replacement or child.
export function beatsStuckRate(rate: number, stuckRate: number | null): boolean {
  if (stuckRate === null) return true

  return Math.round(rate * 1000) > stuckRate * 1000
}

// Lowest 0.01 sat/vB step strictly above the stuck rate, clamped to the send ceiling.
export function minimumStepRate(stuckRate: number | null): number {
  if (stuckRate === null) return minimumFeeRate

  const thousandths = Math.floor(stuckRate * 1000 + 1e-9)
  const nextHundredth = (Math.floor(thousandths / 10) + 1) / 100

  return Math.min(maximumFeeRate, Math.max(minimumFeeRate, nextHundredth))
}

export function bumpRateProblem(
  input: string,
  parsed: number | null,
  stuckRate: number | null,
): string | null {
  if (input.trim() === '') return null
  if (parsed === null) return feeRateRange
  if (stuckRate !== null && !beatsStuckRate(parsed, stuckRate)) {
    return `Must be above ${formatFeeRate(stuckRate)}.`
  }

  return null
}

export function isTooLowForBump(parsed: number | null, stuckRate: number | null): boolean {
  return parsed !== null && stuckRate !== null && !beatsStuckRate(parsed, stuckRate)
}

export function bumpRateDelta(rate: number | null, stuckRate: number | null): number | null {
  if (rate === null || stuckRate === null || !beatsStuckRate(rate, stuckRate)) return null

  const delta = Math.round((rate - stuckRate) * 1000) / 1000

  return delta > 0 ? delta : null
}

// Starts at a valid rate above the stuck transaction: Normal or Fast when the mempool is busier,
// otherwise a +1 sat/vB step above what the stuck transaction pays.
export function suggestedBumpRate(
  stuckRate: number | null,
  estimates: FeeOptions | null,
): number | null {
  const floor = defaultBumpFloor(stuckRate)

  if (estimates) {
    for (const candidate of [estimates.normal, estimates.fast]) {
      if (meetsFloor(candidate, stuckRate, floor)) return candidate
    }
  }

  if (floor !== null && isValidFeeRate(floor) && beatsStuckRate(floor, stuckRate)) return floor

  const minimum = minimumStepRate(stuckRate)

  return stuckRate !== null && isValidFeeRate(minimum) && beatsStuckRate(minimum, stuckRate)
    ? minimum
    : null
}

// Offers live mempool speeds when at least two distinct estimates clear the bump floor, otherwise
// clean relative steps (+1, +2, +5, +10) above the stuck rate (keeping Fast when it clears alone).
export function bumpPresets(stuckRate: number | null, estimates: FeeOptions | null): BumpPreset[] {
  const floor = defaultBumpFloor(stuckRate)
  const validEstimates = distinctEstimates(estimates, stuckRate, floor)

  if (validEstimates.length >= 2) {
    const top = validEstimates[validEstimates.length - 1]
    const urgent = top ? roundTenthUp(Math.max(top.rate * 1.5, top.rate + 5)) : null

    if (
      top &&
      urgent !== null &&
      urgent > top.rate &&
      isValidFeeRate(urgent) &&
      validEstimates.length < 4
    ) {
      return [...validEstimates, { label: 'Urgent', rate: urgent }]
    }

    return validEstimates
  }

  if (stuckRate === null) return validEstimates

  const relative = [1, 2, 5, 10]
    .map((step) => ({ label: `+${step}`, rate: roundTenthUp(stuckRate + step) }))
    .filter(({ rate }) => isValidFeeRate(rate) && beatsStuckRate(rate, stuckRate))

  const singleEstimate = validEstimates[0]

  if (!singleEstimate) return relative

  const matchingIndex = relative.findIndex(
    ({ rate }) => Math.abs(rate - singleEstimate.rate) < 0.005,
  )

  if (matchingIndex !== -1) {
    return relative.map((preset, index) => (index === matchingIndex ? singleEstimate : preset))
  }

  return [...relative.slice(0, 3), singleEstimate].sort((first, second) => first.rate - second.rate)
}

export function stepBumpRate(
  input: string,
  delta: 1 | -1,
  stuckRate: number | null,
  fallback: number,
): string {
  const current = parseFeeRate(input) ?? fallback
  const floor = minimumStepRate(stuckRate)
  const stepped = Math.round((current + delta) * 100) / 100

  return String(Math.min(maximumFeeRate, Math.max(floor, stepped)))
}

export function formatRateNumber(rate: number): string {
  const digits = rate < 1 ? 3 : 2

  return rate.toLocaleString('en-US', { maximumFractionDigits: digits })
}

function defaultBumpFloor(stuckRate: number | null): number | null {
  if (stuckRate === null) return null

  return roundTenthUp(stuckRate + relayFeeRate)
}

function meetsFloor(rate: number, stuckRate: number | null, floor: number | null): boolean {
  if (!isValidFeeRate(rate) || !beatsStuckRate(rate, stuckRate)) return false

  return floor === null || rate >= floor
}

function distinctEstimates(
  estimates: FeeOptions | null,
  stuckRate: number | null,
  floor: number | null,
): BumpPreset[] {
  if (!estimates) return []

  const tiers: BumpPreset[] = [
    { label: 'Slow', rate: estimates.slow },
    { label: 'Normal', rate: estimates.normal },
    { label: 'Fast', rate: estimates.fast },
  ]
  const unique: BumpPreset[] = []

  for (const tier of tiers) {
    if (!meetsFloor(tier.rate, stuckRate, floor)) continue

    const existing = unique.findIndex((item) => item.rate === tier.rate)

    if (existing !== -1) {
      unique[existing] = tier
    } else {
      unique.push(tier)
    }
  }

  return unique.sort((first, second) => first.rate - second.rate)
}

function roundTenthUp(rate: number): number {
  return Math.ceil(Math.round(rate * 1000) / 100) / 10
}
