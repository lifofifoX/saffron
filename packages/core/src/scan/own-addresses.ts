import type { AddressChain } from '../keys/paths'
import type { OwnAddress } from '../transactions/transaction-check'
import { gapLimit, lastScannedIndex } from './gap-limit'

export type UsedIndexes = {
  receive: readonly number[]
  change: readonly number[]
  ordinals: readonly number[] // on a chain of ordinals addresses; none where the lane is one address
  // The highest receive index the wallet issued or reserved for a payout, used or not. A payout
  // may be reserved past the gap, so the receive lane's window is a full gap past this one too.
  handedOutReceive?: number
  // The contiguous receive prefix checked by this discovery, when it ran one.
  scannedReceiveThrough?: number
}

export type LaneAddresses = {
  ordinalsChain: boolean // whether the ordinals lane has addresses after its first
  ordinals: (index: number) => string
  payment: (chain: AddressChain, index: number) => string
}

// The ordinals lane of a wallet that has one ordinals address: the first, and none after it.
export function firstOrdinalsOnly<Address>(address: Address): (index: number) => Address {
  return (index) => {
    if (index !== 0) throw new Error(`This wallet has no ordinals address at index ${index}`)

    return address
  }
}

// The addresses a wallet knows as its own: each lane up to a full gap past its last index used or
// handed out, the same window a scan reads, and only the first ordinals address where the lane is
// one address.
export function* ownAddressEntries(
  addresses: LaneAddresses,
  used: UsedIndexes,
  includesLane: (role: OwnAddress['role']) => boolean = () => true,
): Generator<[string, OwnAddress]> {
  if (includesLane('ordinals')) {
    const last = addresses.ordinalsChain ? lastScannedIndex(used.ordinals) : 0
    for (let index = 0; index <= last; index += 1) {
      yield [addresses.ordinals(index), { role: 'ordinals', index, used: true }]
    }
  }

  for (const chain of ['receive', 'change'] as const) {
    if (!includesLane(chain)) continue
    const usedOnChain = new Set(used[chain])
    const lastIndex = lastScannedIndex(
      used[chain],
      gapLimit,
      chain === 'receive' ? used.handedOutReceive : undefined,
    )

    for (let index = 0; index <= lastIndex; index += 1) {
      yield [addresses.payment(chain, index), { role: chain, index, used: usedOnChain.has(index) }]
    }
  }
}

export function ownAddressLookup(
  addresses: LaneAddresses,
  used: UsedIndexes,
): (address: string) => OwnAddress | null {
  const known = new Map(ownAddressEntries(addresses, used))
  return (address) => known.get(address) ?? null
}
