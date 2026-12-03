export type AddressChainScan = {
  gapLimit: number
  maximumAddressIndex: number
  usedIndexes: readonly number[]
  // where to start, for a caller that has checked every index before it; the first one otherwise
  firstIndex?: number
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
  'If you’re expecting a payment, sync after it confirms. To reuse an address, choose the highest-numbered address with a copy button in the receiving wallet’s Bitcoin addresses and sync after payment confirms.'

// The highest address index a scan reaches on one lane before it stops with an error.
export const maximumAddressIndex = 20_000

// Leave a full gap after the last issued address so a restore can finish scanning.
export function lastRecoverableIndex(confirmedIndex: number): number {
  return Math.min(lastScannedIndex([confirmedIndex], gapLimit), maximumAddressIndex - gapLimit)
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
  let endIndex = lastScannedIndex(scan.usedIndexes, scan.gapLimit)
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
    endIndex = lastScannedIndex([...scan.usedIndexes, ...found], scan.gapLimit)
  }

  return found
}

// A scan covers every index up to a full gap past the last used one.
export function lastScannedIndex(usedIndexes: readonly number[], gapLimit: number): number {
  return highestIndex(usedIndexes) + gapLimit
}

// Whether a scan reaches an index: no address is handed out past a full gap of unused ones,
// where a restore would not find it.
export function isScannedIndex(usedIndexes: readonly number[], index: number): boolean {
  return index <= lastScannedIndex(usedIndexes, gapLimit)
}

export function highestIndex(indexes: readonly number[]): number {
  return indexes.reduce((highest, index) => Math.max(highest, index), -1)
}

function range(start: number, end: number): number[] {
  return Array.from({ length: end - start + 1 }, (_, offset) => start + offset)
}
