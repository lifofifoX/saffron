import { type OutputType, parseAddress } from '../addresses/parse'
import type { BitcoinNetwork } from '../networks'
import { outpointOf, uniqueByOutpoint, type WalletUtxo } from '../utxos/types'
import { dustLimitFor, sumValues } from './amounts'
import { estimateVirtualSize, feeForVirtualSize } from './size'

export class InsufficientFundsError extends Error {
  override name = 'InsufficientFundsError'
  readonly required: bigint
  readonly available: bigint

  constructor(required: bigint, available: bigint) {
    super(`Insufficient funds: ${required} SATS required, ${available} SATS available`)
    this.required = required
    this.available = available
  }
}

export type CoinSelectionOptions = {
  requiredInputs: WalletUtxo[]
  candidates: WalletUtxo[]
  outputs: { address: string; value: bigint }[]
  feeRate: number
  // The fee for a transaction of this size, when a rate alone doesn't say it, as for a replacement.
  feeFor?: (virtualSize: number) => bigint
  changeAddress: string
  network: BitcoinNetwork
}

export type CoinSelection = {
  inputs: WalletUtxo[]
  fee: bigint
  change: bigint
  virtualSize: number
}

type SelectionTarget = {
  amount: bigint
  outputTypes: OutputType[]
  changeType: OutputType
  feeFor: (virtualSize: number) => bigint
}

export function selectCoins(options: CoinSelectionOptions): CoinSelection {
  const target: SelectionTarget = {
    amount: sumValues(options.outputs),
    outputTypes: options.outputs.map(
      (output) => parseAddress(output.address, options.network).outputType,
    ),
    changeType: parseAddress(options.changeAddress, options.network).outputType,
    feeFor: options.feeFor ?? ((virtualSize) => feeForVirtualSize(virtualSize, options.feeRate)),
  }
  const pool = fundingPool(options.requiredInputs, options.candidates)

  for (let candidateCount = 0; candidateCount <= pool.length; candidateCount += 1) {
    const selection = settle([...options.requiredInputs, ...pool.slice(0, candidateCount)], target)

    if (selection) return selection
  }

  const everything = [...options.requiredInputs, ...pool]

  throw new InsufficientFundsError(
    target.amount + estimateWithoutChange(everything, target).fee,
    sumValues(everything),
  )
}

function settle(inputs: WalletUtxo[], target: SelectionTarget): CoinSelection | undefined {
  const total = sumValues(inputs)
  const withoutChange = estimateWithoutChange(inputs, target)

  if (total < target.amount + withoutChange.fee) return undefined

  const virtualSize = estimateVirtualSize({
    inputs: inputs.map((utxo) => utxo.spend),
    outputTypes: [...target.outputTypes, target.changeType],
  })
  const change = total - target.amount - target.feeFor(virtualSize)

  if (change >= dustLimitFor(target.changeType)) {
    return { inputs, fee: total - target.amount - change, change, virtualSize }
  }

  return {
    inputs,
    fee: total - target.amount,
    change: 0n,
    virtualSize: withoutChange.virtualSize,
  }
}

function estimateWithoutChange(
  inputs: WalletUtxo[],
  target: SelectionTarget,
): { fee: bigint; virtualSize: number } {
  const virtualSize = estimateVirtualSize({
    inputs: inputs.map((utxo) => utxo.spend),
    outputTypes: target.outputTypes,
  })

  return { fee: target.feeFor(virtualSize), virtualSize }
}

function fundingPool(requiredInputs: WalletUtxo[], candidates: WalletUtxo[]): WalletUtxo[] {
  const required = new Set(requiredInputs.map(outpointOf))

  return uniqueByOutpoint([...candidates].sort(largestFirst)).filter(
    (utxo) => !required.has(outpointOf(utxo)),
  )
}

export function largestFirst(first: WalletUtxo, second: WalletUtxo): number {
  if (first.value !== second.value) return first.value > second.value ? -1 : 1

  const firstOutpoint = outpointOf(first)
  const secondOutpoint = outpointOf(second)

  if (firstOutpoint === secondOutpoint) return 0

  return firstOutpoint < secondOutpoint ? -1 : 1
}
