import { hex } from '@scure/base'
import { Script, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { buildBitcoinSend, readBumpedTransaction, signPlan, trucMessage } from '../src'
import { external, keys, network, privateKeys, signableUtxo } from './wallet-fixtures'

function signedSend() {
  const plan = buildBitcoinSend({
    spendable: [signableUtxo(1, keys.receive, 100_000n)],
    recipient: external.taproot,
    amount: 30_000n,
    feeRate: 2,
    changeAddress: keys.change.address,
    network,
  })

  return signPlan(plan, privateKeys, network)
}

describe('readBumpedTransaction', () => {
  it('reads the coins, outputs and size of a broadcast transaction', () => {
    const { transactionHex, txid } = signedSend()
    const bumped = readBumpedTransaction(transactionHex)

    expect(bumped.txid).toBe(txid)
    expect(bumped.inputs).toHaveLength(1)
    expect(bumped.outputCount).toBe(2)
    expect(bumped.virtualSize).toBe(Transaction.fromRaw(hex.decode(transactionHex)).vsize)
  })

  it('reads one with an output that pays no address', () => {
    const transaction = new Transaction({ allowUnknownOutputs: true })

    transaction.addInput({ txid: 'ab'.repeat(32), index: 0 })
    transaction.addOutput({ script: Script.encode(['RETURN', new Uint8Array([13])]), amount: 0n })

    const transactionHex = hex.encode(transaction.toBytes(true, false))

    expect(readBumpedTransaction(transactionHex).outputCount).toBe(1)
  })

  it('refuses a version 3 one', () => {
    const { transactionHex } = signedSend()
    const truc = `03${transactionHex.slice(2)}`

    expect(transactionHex.startsWith('02000000')).toBe(true)
    expect(() => readBumpedTransaction(truc)).toThrow(trucMessage)
  })
})
