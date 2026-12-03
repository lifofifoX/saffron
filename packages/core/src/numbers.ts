// A whole number that can be an index, a height or an amount: safe to do arithmetic on, never negative.
export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
