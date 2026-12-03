import type { BitcoinNetwork } from '../networks'

export type AddressChain = 'receive' | 'change'

const chainIndexes: Record<AddressChain, number> = { receive: 0, change: 1 }
export const hardenedOffset = 2 ** 31

export function ordinalsAccountPath(network: BitcoinNetwork): string {
  return `m/86'/${network.coinType}'/0'`
}

export function paymentAccountPath(network: BitcoinNetwork): string {
  return `m/84'/${network.coinType}'/0'`
}

export function chainIndex(chain: AddressChain): number {
  return chainIndexes[chain]
}

export function assertAddressIndex(index: number): void {
  if (Number.isInteger(index) && index >= 0 && index < hardenedOffset) return

  throw new Error(`Invalid address index: ${index}`)
}
