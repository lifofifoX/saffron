export type SatFlowInput = {
  outpoint: string
  value: bigint
  inscriptions: string[]
  protected: boolean
  intendedOutputIndex?: number
}

export type SatRange = {
  inputIndex: number
  outputIndex: number | null // null = fee
  start: bigint // offset of the first sat within the input
  length: bigint
}

export type AssetRiskOutcome =
  | 'burned-as-fee'
  | 'split-across-outputs'
  | 'unintended-output'
  | 'output-without-address' // OP_RETURN, or another script with no address

// What an inscription at risk would do, after "would".
export const assetRiskWords: Record<AssetRiskOutcome, string> = {
  'burned-as-fee': 'be lost to the fee',
  'split-across-outputs': 'be split across outputs',
  'unintended-output': 'land in the wrong output',
  'output-without-address': 'land in an output with no address',
}

export type AssetRisk = {
  inputIndex: number
  outpoint: string
  inscriptions: string[]
  outcome: AssetRiskOutcome
  severity: 'block' | 'warn'
}

// "Input 2's inscription would be lost to the fee": how a site's PSBT refusal or notice names a risk.
export function assetRiskMessage({ inputIndex, inscriptions, outcome }: AssetRisk): string {
  const noun = inscriptions.length === 1 ? 'inscription' : 'inscriptions'

  return `Input ${inputIndex}'s ${noun} would ${assetRiskWords[outcome]}`
}

export class AssetAtRiskError extends Error {
  override name = 'AssetAtRiskError'
  readonly risks: AssetRisk[]

  constructor(risks: AssetRisk[]) {
    const summary = risks.map((risk) => `input ${risk.inputIndex} ${risk.outcome}`).join(', ')

    super(`Transaction puts inscriptions at risk: ${summary}`)
    this.risks = risks
  }
}

export function traceSatFlow(
  inputs: { value: bigint }[],
  outputs: { value: bigint }[],
): SatRange[] {
  return rangesByInput(inputs, outputs).flat()
}

export function rangesByInput(
  inputs: readonly { value: bigint }[],
  outputs: readonly { value: bigint }[],
): SatRange[][] {
  let outputIndex = 0
  let outputLeft = outputs[0]?.value ?? 0n

  return inputs.map(({ value }, inputIndex) => {
    const ranges: SatRange[] = []
    let start = 0n

    while (start < value && outputIndex < outputs.length) {
      if (outputLeft <= 0n) {
        outputIndex++
        outputLeft = outputs[outputIndex]?.value ?? 0n
        continue
      }

      const length = minimum(value - start, outputLeft)

      ranges.push({ inputIndex, outputIndex, start, length })
      start += length
      outputLeft -= length
    }

    if (start < value) ranges.push({ inputIndex, outputIndex: null, start, length: value - start })
    return ranges
  })
}

export function findAssetRisks(
  inputs: SatFlowInput[],
  outputs: { value: bigint; address?: string | null }[],
): AssetRisk[] {
  return reviewSatFlow(inputs, outputs).risks
}

// An output's address is null when its script has none; outputs Saffron builds always have one.
export function reviewSatFlow(
  inputs: SatFlowInput[],
  outputs: { value: bigint; address?: string | null }[],
): { ranges: SatRange[][]; risks: AssetRisk[] } {
  const ranges = rangesByInput(inputs, outputs)
  const risks = inputs.flatMap<AssetRisk>((input, inputIndex) => {
    if (input.inscriptions.length === 0) return []

    const destinations = (ranges[inputIndex] ?? []).map((range) => range.outputIndex)
    const outcome = riskOutcome(destinations, input.intendedOutputIndex, outputs)

    if (!outcome) return []

    const severity = input.protected || input.intendedOutputIndex !== undefined ? 'block' : 'warn'

    return [
      { inputIndex, outpoint: input.outpoint, inscriptions: input.inscriptions, outcome, severity },
    ]
  })
  return { ranges, risks }
}

function riskOutcome(
  destinations: (number | null)[],
  intendedOutputIndex: number | undefined,
  outputs: { address?: string | null }[],
): AssetRiskOutcome | undefined {
  if (destinations.includes(null)) return 'burned-as-fee'

  if (
    intendedOutputIndex !== undefined &&
    destinations.some((outputIndex) => outputIndex !== intendedOutputIndex)
  ) {
    return 'unintended-output'
  }

  if (destinations.length > 1) return 'split-across-outputs'

  if (
    destinations.some(
      (outputIndex) => outputIndex !== null && outputs[outputIndex]?.address === null,
    )
  ) {
    return 'output-without-address'
  }

  return undefined
}

function minimum(first: bigint, second: bigint): bigint {
  return first < second ? first : second
}
