import { transactionIdOf } from '@saffron/core'

// A transaction spending output 0 of the transaction whose txid is `funding` repeated, and paying
// 1,000 SATS to OP_TRUE, with its txid, as Esplora answers one.
export function rawTransaction(funding = '11'): { hex: string; txid: string } {
  const hex = [
    '02000000', // version
    '01',
    funding.repeat(32),
    '00000000', // output 0
    '00', // no script
    'ffffffff',
    '01',
    'e803000000000000', // 1,000 SATS
    '0151', // OP_TRUE
    '00000000', // lock time
  ].join('')

  return { hex, txid: transactionIdOf(hex) }
}
