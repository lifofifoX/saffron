// A rate paid can sit between the 0.01 steps people choose, so small ones keep a third decimal.
export function formatFeeRate(rate: number): string {
  const digits = rate < 1 ? 3 : 2

  return `${rate.toLocaleString('en-US', { maximumFractionDigits: digits })} sat/vB`
}
