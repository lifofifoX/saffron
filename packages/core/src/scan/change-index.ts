import { lastReachableUsedIndex, lastRecoverableIndex } from './gap-limit'

export const changeWindowFullMessage =
  'Transactions that can still confirm hold every change address within the gap limit. Send once some of them confirm or are replaced.'

// A seed restore must be able to find fresh change. Manually discovered payments beyond a gap
// don't extend its window. Reservations and indexes held by proposals stay unavailable.
export function freeChangeIndex(
  used: readonly number[],
  reserved: number,
  held: Iterable<number>,
): number {
  const taken = new Set(held)
  const reachable = lastReachableUsedIndex(used)
  let index = Math.max(reachable, reserved) + 1

  while (taken.has(index)) index += 1

  if (index > lastRecoverableIndex(reachable)) throw new Error(changeWindowFullMessage)

  return index
}
