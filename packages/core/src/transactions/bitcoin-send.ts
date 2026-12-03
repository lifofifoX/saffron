import { type ParsedAddress, parseAddress } from '../addresses/parse'
import type { BitcoinNetwork } from '../networks'
import { uniqueByOutpoint, type WalletUtxo } from '../utxos/types'
import { dustLimitFor, sumValues } from './amounts'
import { InsufficientFundsError, selectCoins } from './coin-selection'
import { changeOutputs, createPlan, type PlannedOutput, type TransactionPlan } from './plan'
import { estimateVirtualSize, feeForVirtualSize } from './size'

export type BitcoinSendOptions = {
  spendable: WalletUtxo[]
  keptInputs?: WalletUtxo[] // a replacement spends every coin of the transaction it replaces
  recipient: string
  amount: bigint | 'max'
  feeRate: number
  changeAddress: string
  network: BitcoinNetwork
}

export function buildBitcoinSend(options: BitcoinSendOptions): TransactionPlan {
  const recipient = parseAddress(options.recipient, options.network)
  const recipientDustLimit = dustLimitFor(recipient.outputType)

  if (options.amount === 'max') return buildMaximumSend(options, recipient)
  if (options.amount < recipientDustLimit) {
    throw new RangeError(
      `Amount must be at least ${recipientDustLimit} SATS for a ${recipient.outputType} address`,
    )
  }

  const selection = selectCoins({
    requiredInputs: options.keptInputs ?? [],
    candidates: options.spendable,
    outputs: [{ address: recipient.address, value: options.amount }],
    feeRate: options.feeRate,
    changeAddress: options.changeAddress,
    network: options.network,
  })

  return createPlan({
    inputs: selection.inputs,
    outputs: [
      { address: recipient.address, value: options.amount, kind: 'recipient' },
      ...changeOutputs(selection.change, options.changeAddress, options.network),
    ],
    feeRate: options.feeRate,
    virtualSize: selection.virtualSize,
    network: options.network,
  })
}

function buildMaximumSend(options: BitcoinSendOptions, recipient: ParsedAddress): TransactionPlan {
  const inputs = uniqueByOutpoint([...(options.keptInputs ?? []), ...options.spendable])
  const { output, virtualSize } = maximumSend(inputs, recipient, options.feeRate)

  return createPlan({
    inputs,
    outputs: [output],
    feeRate: options.feeRate,
    virtualSize,
    network: options.network,
  })
}

// The one output of a send of every one of the coins: all they hold, less the fee.
export function maximumSend(
  inputs: readonly WalletUtxo[],
  recipient: ParsedAddress,
  feeRate: number,
): { output: PlannedOutput; virtualSize: number } {
  const virtualSize = estimateVirtualSize({
    inputs: inputs.map((utxo) => utxo.spend),
    outputTypes: [recipient.outputType],
  })
  const fee = feeForVirtualSize(virtualSize, feeRate)
  const available = sumValues(inputs)
  const amount = available - fee
  const recipientDustLimit = dustLimitFor(recipient.outputType)

  if (amount < recipientDustLimit) {
    throw new InsufficientFundsError(fee + recipientDustLimit, available)
  }

  return { output: { address: recipient.address, value: amount, kind: 'recipient' }, virtualSize }
}
