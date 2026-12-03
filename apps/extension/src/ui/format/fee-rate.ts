import { isValidFeeRate, maximumFeeRate, minimumFeeRate } from '@saffron/core'

const feeRatePattern = /^\d+(?:\.\d*)?$/

export function parseFeeRate(input: string): number | null {
  const rate = typedRate(input)

  return rate !== null && isValidFeeRate(rate) ? rate : null
}

// The arrow keys move a rate by 0.01 sat/vB, or by 1 with Shift, onto the 0.01 grid and
// within the valid range. An empty or unreadable field starts from `start`.
export function stepFeeRate(
  input: string,
  direction: 1 | -1,
  large: boolean,
  start = minimumFeeRate,
): string {
  const hundredths = Math.round((typedRate(input) ?? start) * 100) + direction * (large ? 100 : 1)

  return String(Math.min(maximumFeeRate, Math.max(minimumFeeRate, hundredths / 100)))
}

function typedRate(input: string): number | null {
  const trimmed = input.trim()

  return feeRatePattern.test(trimmed) ? Number(trimmed) : null
}
