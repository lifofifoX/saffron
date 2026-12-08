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

// The indexes still to check in one discovery. A known payment opens a gap after itself;
// overlapping gaps share their indexes. A local issuance also keeps its whole prefix in scope.
export class AddressScanWindow {
  private readonly checked: Set<number>
  private readonly used: Set<number>
  private pending: number[] = []

  constructor(private readonly scan: Omit<AddressChainScan, 'addressesAt' | 'usedAmong'>) {
    this.checked = new Set(scan.usedIndexes)
    this.used = new Set(scan.usedIndexes)
    this.check(0, (scan.handedOutIndex ?? -1) + scan.gapLimit)
    for (const index of this.used) this.check(index + 1, index + scan.gapLimit)
  }

  check(first: number, last = first): void {
    if (last > this.scan.maximumAddressIndex) throw new AddressScanLimitError()
    for (let index = Math.max(first, this.scan.firstIndex ?? 0); index <= last; index++) {
      if (this.checked.has(index)) continue
      this.checked.add(index)
      this.pending.push(index)
    }
  }

  addUsed(index: number, fillPrefix = false): void {
    if (this.used.has(index)) return
    this.used.add(index)
    this.checked.add(index)
    this.check(fillPrefix ? this.checkedThrough() + 1 : index + 1, index + this.scan.gapLimit)
  }

  nextIndexes(): number[] {
    const indexes = this.pending
    this.pending = []
    return indexes.filter((index) => !this.used.has(index)).sort((a, b) => a - b)
  }

  usedIndexes(): number[] {
    return [...this.used].sort((a, b) => a - b)
  }

  checkedThrough(): number {
    let next = 0
    while (this.checked.has(next)) next++
    return next - 1
  }
}

// Checks every address not yet known to be used, from the first one until a full gap past the
// last used or handed-out one. A caller that checked a prefix names the first index past it.
export async function scanAddressChain(scan: AddressChainScan): Promise<number[]> {
  const window = new AddressScanWindow({
    ...scan,
    handedOutIndex: Math.max(scan.handedOutIndex ?? -1, highestIndex(scan.usedIndexes)),
  })
  const found: number[] = []
  for (let indexes = window.nextIndexes(); indexes.length; indexes = window.nextIndexes()) {
    const addresses = await scan.addressesAt(indexes)
    const used = await scan.usedAmong(addresses)
    for (const [position, index] of indexes.entries()) {
      if (!used.has(addresses[position] as string)) continue
      found.push(index)
      window.addUsed(index)
    }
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
