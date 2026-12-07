import { base64, hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'

export function transactionIdOf(transactionHex: string): string {
  return readRawTransaction(transactionHex).id
}

// Each input's outpoint, txid:vout, in input order.
export function inputOutpoints(source: string | Transaction): string[] {
  const transaction = typeof source === 'string' ? readRawTransaction(source) : source

  return Array.from({ length: transaction.inputsLength }, (_, position) => {
    const { txid, index } = transaction.getInput(position)

    if (!txid || index === undefined) throw new Error(`Input ${position} has no outpoint`)

    return `${hex.encode(txid)}:${index}`
  })
}

// The transaction a PSBT carries, without its signing fields.
export function unsignedTransactionOf(psbtBase64: string): string {
  return hex.encode(Transaction.fromPSBT(base64.decode(psbtBase64)).unsignedTx)
}

// A coinbase spends no coin: its one input names no transaction.
export function isCoinbaseTransaction(transaction: Transaction): boolean {
  if (transaction.inputsLength !== 1) return false

  const { txid, index } = transaction.getInput(0)

  return index === 0xffffffff && txid !== undefined && txid.every((byte) => byte === 0)
}

export function hasFinalScript(input: ReturnType<Transaction['getInput']>): boolean {
  return input.finalScriptSig !== undefined || input.finalScriptWitness !== undefined
}

// A wallet that finalized a PSBT moved its signatures into each input's witness, where they no
// longer sit by key.
export function hasFinalizedInputs(psbtBase64: string): boolean {
  const transaction = Transaction.fromPSBT(base64.decode(psbtBase64), {
    allowUnknownInputs: true,
    allowUnknownOutputs: true,
  })

  return Array.from({ length: transaction.inputsLength }, (_, position) =>
    transaction.getInput(position),
  ).some(hasFinalScript)
}

export function readRawTransaction(transactionHex: string): Transaction {
  return Transaction.fromRaw(hex.decode(transactionHex), {
    allowUnknownInputs: true,
    allowUnknownOutputs: true,
    allowUnknownVersion: true,
    disableScriptCheck: true,
  })
}
