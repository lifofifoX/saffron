import { feeForVirtualSize } from './size'

// The least rate every node relays, and what a replacement adds for its own size. Bitcoin Core
// 29.1 lowered both defaults, so a bump paying the old ones relays on old nodes and new.
export const relayFeeRate = 1

export type PaidFee = { fee: bigint; virtualSize: number }

export function feeRateOf(paid: PaidFee): number {
  return Number(paid.fee) / paid.virtualSize
}

// A child and its unconfirmed parent, which miners take together.
export function packageOf(parent: PaidFee, child: PaidFee): PaidFee {
  return { fee: parent.fee + child.fee, virtualSize: parent.virtualSize + child.virtualSize }
}

// BIP125: a replacement pays the fee it replaces plus the relay fee for its own size, at a
// higher rate.
export function outbids(replacement: PaidFee, replaced: PaidFee): boolean {
  return (
    replacement.fee >= replaced.fee + feeForVirtualSize(replacement.virtualSize, relayFeeRate) &&
    perThousand(replacement) > perThousand(replaced)
  )
}

// The least fee a replacement of this size pays at the rate asked that still outbids. Replacing a
// child of an unconfirmed parent, it keeps paying for the parent too.
export function replacementFee(
  replaced: PaidFee,
  feeRate: number,
  virtualSize: number,
  parent: PaidFee | null = null,
): bigint {
  return largest(
    feeForVirtualSize(virtualSize, feeRate),
    replaced.fee + feeForVirtualSize(virtualSize, relayFeeRate),
    ceilingOf((perThousand(replaced) + 1n) * BigInt(virtualSize), 1000n),
    parent ? childFee(parent, feeRate, virtualSize) : 0n,
  )
}

// What a child pays so it and its unconfirmed parent pay the rate together, and at least the
// relay fee for its own size.
export function childFee(parent: PaidFee, feeRate: number, virtualSize: number): bigint {
  return largest(
    feeForVirtualSize(parent.virtualSize + virtualSize, feeRate) - parent.fee,
    feeForVirtualSize(virtualSize, relayFeeRate),
  )
}

// Older Bitcoin Core nodes compare rates in whole SATS per 1,000 vB, rounded down, so a replacement
// pays a higher rate in those terms, which is also higher exactly.
function perThousand(paid: PaidFee): bigint {
  return (paid.fee * 1000n) / BigInt(paid.virtualSize)
}

function ceilingOf(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator
}

function largest(first: bigint, ...rest: bigint[]): bigint {
  let most = first

  for (const value of rest) {
    if (value > most) most = value
  }

  return most
}
