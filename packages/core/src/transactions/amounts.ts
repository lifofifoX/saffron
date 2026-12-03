import type { OutputType } from '../addresses/parse'
import type { TransactionPlan } from './plan'
import { traceSatFlow } from './sat-flow'

// Bitcoin Core's dust thresholds at its default 3 sat/vB dust relay fee.
const outputDustLimits: Record<OutputType, bigint> = {
  p2tr: 330n,
  p2wpkh: 294n,
  p2wsh: 330n,
  p2sh: 540n,
  p2pkh: 546n,
}

export function dustLimitFor(outputType: OutputType): bigint {
  return outputDustLimits[outputType]
}

export function sumValues(items: readonly { value: bigint }[]): bigint {
  return items.reduce((total, item) => total + item.value, 0n)
}

// What leaves the wallet: its inputs, less change and the outputs paid to its own addresses.
export function amountLeaving(plan: TransactionPlan, ownOutputs: ReadonlySet<number>): bigint {
  const staying = plan.outputs.filter((_, position) => staysInWallet(plan, ownOutputs, position))

  return sumValues(plan.inputs) - sumValues(staying)
}

// The inputs, by position, with SATS that leave the wallet: to the fee, or to an output that isn't
// change or one of its own addresses.
export function inputsLeaving(plan: TransactionPlan, ownOutputs: ReadonlySet<number>): Set<number> {
  const leaving = traceSatFlow(plan.inputs, plan.outputs).filter(
    ({ outputIndex }) => outputIndex === null || !staysInWallet(plan, ownOutputs, outputIndex),
  )

  return new Set(leaving.map(({ inputIndex }) => inputIndex))
}

// Whether an output is the wallet's: its change, or one paid to its own addresses.
function staysInWallet(
  plan: TransactionPlan,
  ownOutputs: ReadonlySet<number>,
  position: number,
): boolean {
  return plan.outputs[position]?.kind === 'change' || ownOutputs.has(position)
}
