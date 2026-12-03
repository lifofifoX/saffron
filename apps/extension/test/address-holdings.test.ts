import { describe, expect, it } from 'vitest'
import {
  coinsByAddress,
  describeAddressHoldings,
  describePaymentAddress,
} from '../src/ui/format/address-holdings'
import { snapshotUtxo } from './popup-render'

const address = 'bcrt1pordinals'

function coin(overrides: Parameters<typeof snapshotUtxo>[0] = {}) {
  return snapshotUtxo({ address, role: 'ordinals', ...overrides })
}

describe('describeAddressHoldings', () => {
  it('counts the inscriptions on every coin of the address, and no other address', () => {
    const utxos = [
      coin({ inscriptionCount: 1 }),
      coin({ inscriptionCount: 1_200 }),
      coin(),
      snapshotUtxo({ address: 'bcrt1pother', role: 'ordinals', inscriptionCount: 5 }),
    ]

    expect(describeAddressHoldings(utxos, address)).toBe('1,201 inscriptions')
    expect(describeAddressHoldings([coin({ inscriptionCount: 1 })], address)).toBe('1 inscription')
  })

  it('counts coins that hold no inscription, and says when there are none', () => {
    expect(describeAddressHoldings([coin()], address)).toBe('1 coin')
    expect(describeAddressHoldings([coin(), coin()], address)).toBe('2 coins')
    expect(describeAddressHoldings([snapshotUtxo()], address)).toBe('Empty')
  })
})

describe('describePaymentAddress', () => {
  const payment = 'bcrt1qpayment'
  const used = { index: 0, address: payment, used: true }
  const unused = { index: 1, address: 'bcrt1qunused', used: false }

  it('counts the coins of the address, and no other address, beside what they hold', () => {
    const utxos = [
      snapshotUtxo({ value: '10000' }),
      snapshotUtxo({ value: '2500' }),
      snapshotUtxo({ address: 'bcrt1qother', value: '700' }),
    ]

    expect(describePaymentAddress(utxos, used)).toEqual({
      state: 'holding',
      note: '2 coins',
      value: 12_500n,
    })
    expect(describePaymentAddress([snapshotUtxo()], used)).toEqual({
      state: 'holding',
      note: '1 coin',
      value: 10_000n,
    })
  })

  it('says whether an address with no coins has been used, before a sync has read any too', () => {
    const elsewhere = [snapshotUtxo({ address: 'bcrt1qother' })]

    expect(describePaymentAddress(elsewhere, used)).toEqual({
      state: 'used',
      note: 'Used',
      value: null,
    })
    expect(describePaymentAddress(elsewhere, unused)).toEqual({
      state: 'unused',
      note: 'Unused',
      value: null,
    })
    expect(describePaymentAddress(undefined, used)).toEqual({
      state: 'used',
      note: 'Used',
      value: null,
    })
  })

  it('matches the unindexed descriptions when backed by coinsByAddress', () => {
    const utxos = [
      coin({ inscriptionCount: 2, value: '10000' }),
      coin({ inscriptionCount: 1, value: '5000' }),
      snapshotUtxo({ address: payment, value: '10000' }),
      snapshotUtxo({ address: payment, value: '2500' }),
      snapshotUtxo({ address: 'bcrt1qother', value: '700' }),
    ]
    const indexed = coinsByAddress(utxos)

    expect(describeAddressHoldings(indexed, address)).toBe(describeAddressHoldings(utxos, address))
    expect(describeAddressHoldings(indexed, 'bcrt1qempty')).toBe('Empty')
    expect(describePaymentAddress(indexed, used)).toEqual(describePaymentAddress(utxos, used))
    expect(describePaymentAddress(indexed, unused)).toEqual(describePaymentAddress(utxos, unused))
    expect(describePaymentAddress(coinsByAddress(undefined), used)).toEqual(
      describePaymentAddress(undefined, used),
    )
  })
})
