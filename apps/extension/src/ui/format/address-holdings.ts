import { inscriptionNoun } from '@saffron/ui'
import type { ListedPaymentAddress, SnapshotUtxo } from '../../shared/wallet-types'

export type AddressCoins = { count: number; value: bigint; inscriptions: number }

type AddressCoinSource = readonly SnapshotUtxo[] | ReadonlyMap<string, AddressCoins>

// Summarizes the wallet's coins by address in one pass so address lists read each row in O(1).
export function coinsByAddress(
  utxos: readonly SnapshotUtxo[] | undefined,
): Map<string, AddressCoins> {
  const byAddress = new Map<string, AddressCoins>()

  if (!utxos) return byAddress

  for (const utxo of utxos) {
    const existing = byAddress.get(utxo.address)
    const value = BigInt(utxo.value)

    if (existing) {
      existing.count += 1
      existing.value += value
      existing.inscriptions += utxo.inscriptionCount
    } else {
      byAddress.set(utxo.address, { count: 1, value, inscriptions: utxo.inscriptionCount })
    }
  }

  return byAddress
}

// What an address holds, in a few words: its inscriptions by count. Coins with none are counted,
// since a sync reads nothing else of them.
export function describeAddressHoldings(utxos: AddressCoinSource, address: string): string {
  const coins = coinsAt(utxos, address)

  if (!coins) return 'Empty'
  if (coins.inscriptions > 0) {
    return `${coins.inscriptions.toLocaleString('en-US')} ${inscriptionNoun(coins.inscriptions)}`
  }

  return coinCount(coins.count)
}

// Said under a payment address Receive shows again after a sync found it paid.
export const usedAddressNote =
  'This address has been used. A new payment to it can be linked to the earlier ones.'

// Said once over the list of a wallet's payment addresses.
export const usedAddressesNote =
  'A used address still receives. A fresh one for each payment keeps them apart.'

export function payoutAddressLabel({ unavailable }: ListedPaymentAddress): string | null {
  if (unavailable === 'payout') return 'Reserved for payout'
  if (unavailable === 'legacy-reservation') return 'Previously reserved range'
  return null
}

// What tells a payment address apart in the list of them: coins on it now, a payment that has
// since left it, or no payment yet.
export type PaymentAddressState = 'holding' | 'used' | 'unused'

export type PaymentAddressHoldings = {
  state: PaymentAddressState
  note: string
  value: bigint | null // what its coins hold, in SATS: null of an address with none
}

// What a payment address holds now: its coins by count beside their sum, and of one with none,
// whether anything has paid it. Before a sync has read the wallet's coins it says only that.
export function describePaymentAddress(
  utxos: AddressCoinSource | undefined,
  { address, used }: ListedPaymentAddress,
): PaymentAddressHoldings {
  const coins = utxos ? coinsAt(utxos, address) : undefined

  if (!coins) {
    return used
      ? { state: 'used', note: 'Used', value: null }
      : { state: 'unused', note: 'Unused', value: null }
  }

  return {
    state: 'holding',
    note: coinCount(coins.count),
    value: coins.value,
  }
}

function coinsAt(source: AddressCoinSource, address: string): AddressCoins | undefined {
  if (source instanceof Map) return source.get(address)

  let count = 0
  let value = 0n
  let inscriptions = 0

  for (const utxo of source as readonly SnapshotUtxo[]) {
    if (utxo.address !== address) continue

    count += 1
    value += BigInt(utxo.value)
    inscriptions += utxo.inscriptionCount
  }

  return count === 0 ? undefined : { count, value, inscriptions }
}

function coinCount(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'coin' : 'coins'}`
}
