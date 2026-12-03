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
  const outputSpans = spansOf(outputs)
  const totalOutput = outputSpans.at(-1)?.end ?? 0n
  const ranges: SatRange[] = []
  let inputStart = 0n

  for (const [inputIndex, input] of inputs.entries()) {
    const inputEnd = inputStart + input.value

    for (const [outputIndex, span] of outputSpans.entries()) {
      const start = maximum(inputStart, span.start)
      const end = minimum(inputEnd, span.end)

      if (start < end) {
        ranges.push({ inputIndex, outputIndex, start: start - inputStart, length: end - start })
      }
    }

    const feeStart = maximum(inputStart, totalOutput)

    if (feeStart < inputEnd) {
      ranges.push({
        inputIndex,
        outputIndex: null,
        start: feeStart - inputStart,
        length: inputEnd - feeStart,
      })
    }

    inputStart = inputEnd
  }

  return ranges
}

// An output's address is null when its script has none; outputs Saffron builds always have one.
export function findAssetRisks(
  inputs: SatFlowInput[],
  outputs: { value: bigint; address?: string | null }[],
): AssetRisk[] {
  const ranges = traceSatFlow(inputs, outputs)

  return inputs.flatMap<AssetRisk>((input, inputIndex) => {
    if (input.inscriptions.length === 0) return []

    const destinations = ranges
      .filter((range) => range.inputIndex === inputIndex)
      .map((range) => range.outputIndex)
    const outcome = riskOutcome(destinations, input.intendedOutputIndex, outputs)

    if (!outcome) return []

    const severity = input.protected || input.intendedOutputIndex !== undefined ? 'block' : 'warn'

    return [
      { inputIndex, outpoint: input.outpoint, inscriptions: input.inscriptions, outcome, severity },
    ]
  })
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

  if (new Set(destinations).size > 1) return 'split-across-outputs'

  if (
    destinations.some(
      (outputIndex) => outputIndex !== null && outputs[outputIndex]?.address === null,
    )
  ) {
    return 'output-without-address'
  }

  return undefined
}

function spansOf(outputs: { value: bigint }[]): { start: bigint; end: bigint }[] {
  let start = 0n

  return outputs.map((output) => {
    const span = { start, end: start + output.value }

    start = span.end

    return span
  })
}

function maximum(first: bigint, second: bigint): bigint {
  return first > second ? first : second
}

function minimum(first: bigint, second: bigint): bigint {
  return first < second ? first : second
}
