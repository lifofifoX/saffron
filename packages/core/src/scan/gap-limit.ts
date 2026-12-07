export type AddressScanRange = { start: number; end: number }

export type AddressChainScan = {
  gapLimit: number
  maximumAddressIndex: number
  usedIndexes: readonly number[]
  // where to start, for a caller that has checked every index before it; the first one otherwise
  firstIndex?: number
  // the highest index handed out that no scan has found used: the scan goes a full gap past it too
  handedOutIndex?: number
  addressesAt: (indexes: number[]) => string[] | Promise<string[]>
  // the addresses among these that any transaction pays or spends
  usedAmong: (addresses: string[]) => Promise<ReadonlySet<string>>
}

// Unused addresses past the last used one that a scan checks, and that wallets may hand out.
export const gapLimit = 20

// What a wallet answers when asked for one more address while a full gap of them is unused: a
// scan would not reach the one after.
export const unusedAddressesMessage = `You already have ${gapLimit} unused addresses. Use one of them first.`

export const protectedWindowFullMessage =
  'Use the highest-numbered protected address with a copy button. Sync after its payment confirms.'

export const receiveWindowFullMessage =
  'The next Bitcoin address is outside the recovery window for site requests. Sync after an earlier payment confirms.'

// The highest address index a scan reaches on one lane before it stops with an error.
export const maximumAddressIndex = 20_000

// The highest index a wallet hands out: a scan still reads a full gap past it.
export const lastIssuableIndex = maximumAddressIndex - gapLimit

// Leave a full gap after the last issued address so a restore can finish scanning.
export function lastRecoverableIndex(reachableIndex: number): number {
  return Math.min(lastScannedIndex([reachableIndex]), lastIssuableIndex)
}

export class AddressScanLimitError extends Error {
  constructor() {
    super('The server reports more used addresses than Saffron can scan.')
    this.name = 'AddressScanLimitError'
  }
}

// Checks every address not yet known to be used, from the first one until a full
// gap of unused addresses past the last used one, so a payment to an older issued
// address is found even after a newer one was used. Returns the used indexes it
// found. A caller that checked the first indexes itself names the one to go on from.
export async function scanAddressChain(scan: AddressChainScan): Promise<number[]> {
  const known = new Set(scan.usedIndexes)
  const found: number[] = []
  const lastIndex = () =>
    lastScannedIndex([...scan.usedIndexes, ...found], scan.gapLimit, scan.handedOutIndex)
  let endIndex = lastIndex()
  let nextIndex = scan.firstIndex ?? 0

  while (nextIndex <= endIndex) {
    if (endIndex > scan.maximumAddressIndex) throw new AddressScanLimitError()

    const indexes = range(nextIndex, endIndex).filter((index) => !known.has(index))
    const addresses = await scan.addressesAt(indexes)
    const used = await scan.usedAmong(addresses)

    for (const [position, index] of indexes.entries()) {
      if (used.has(addresses[position] as string)) found.push(index)
    }

    nextIndex = endIndex + 1
    endIndex = lastIndex()
  }

  return found
}

// A scan reaches a full gap past the highest index used or handed out on this lane.
export function lastScannedIndex(
  indexes: readonly number[],
  gap = gapLimit,
  handedOutIndex = -1,
): number {
  return Math.max(highestIndex(indexes), handedOutIndex) + gap
}

// Whether a scan reaches an index: no address is handed out past a full gap of unused ones,
// where a restore would not find it.
export function isScannedIndex(usedIndexes: readonly number[], index: number): boolean {
  return index <= lastScannedIndex(usedIndexes)
}

// Seed recovery begins before index zero. A local receive window can begin at a payout
// reservation. Only a payment within the current gap can extend either window.
export function lastReachableUsedIndex(
  indexes: readonly number[],
  counts: (index: number) => boolean = () => true,
  startIndex = -1,
): number {
  let last = startIndex
  for (const index of [...indexes].sort((a, b) => a - b)) {
    if (!isScannedIndex([last], index)) break
    if (index > last && counts(index)) last = index
  }
  return last
}

// The next inclusive batch past what discovery and earlier manual scans checked, capped at
// `lastIssuableIndex` so any newly found address still leaves a full gap inside `maximumAddressIndex`.
export function nextAddressScanRange(
  scannedThrough: number,
  count = gapLimit,
  ceiling = lastIssuableIndex,
): AddressScanRange | null {
  const start = scannedThrough + 1

  if (start > ceiling) return null

  return { start, end: Math.min(start + count - 1, ceiling) }
}

export function highestIndex(indexes: readonly number[]): number {
  return indexes.reduce((highest, index) => Math.max(highest, index), -1)
}

function range(start: number, end: number): number[] {
  return Array.from({ length: end - start + 1 }, (_, offset) => start + offset)
}
