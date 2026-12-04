import { rawTransactionVirtualSize } from './size'
import { inputOutpoints, readRawTransaction } from './transaction-id'

// A transaction in the mempool that a fee bump replaces or pays for, read from its raw form.
export type BumpedTransaction = {
  txid: string
  inputs: string[] // outpoints, in order
  outputCount: number
  virtualSize: number
}

export const trucMessage = "This transaction is version 3 (TRUC), whose fee Saffron can't bump."

export function readBumpedTransaction(transactionHex: string): BumpedTransaction {
  const transaction = readRawTransaction(transactionHex)

  if (transaction.version === 3) throw new Error(trucMessage)

  return {
    txid: transaction.id,
    inputs: inputOutpoints(transactionHex),
    outputCount: transaction.outputsLength,
    virtualSize: rawTransactionVirtualSize(transaction, transactionHex.length / 2),
  }
}
