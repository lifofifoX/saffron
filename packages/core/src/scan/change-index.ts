import { highestIndex, isScannedIndex } from './gap-limit'

export const changeWindowFullMessage =
  'Transactions that can still confirm hold every change address within the gap limit. Send once some of them confirm or are replaced.'

// The first change index past every used or reserved one that no signed or proposed transaction
// still holds. It stays within a full gap of the last used one, which reservations don't move, so
// a restore that scans the change chain finds it.
export function freeChangeIndex(
  used: readonly number[],
  reserved: number,
  held: Iterable<number>,
): number {
  const taken = new Set(held)
  let index = Math.max(highestIndex(used), reserved) + 1

  while (taken.has(index)) index += 1

  if (!isScannedIndex(used, index)) throw new Error(changeWindowFullMessage)

  return index
}
