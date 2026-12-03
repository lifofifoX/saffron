import { traceSatFlow } from './sat-flow'

// A stretch of an input's SATS, from start within the input, and where it lands: the output and
// its offset there.
export type PlacedSats = { outputIndex: number; offset: bigint; start: bigint; length: bigint }

// Where every sat of a coin must land. A fee bump keeps a coin that may carry inscriptions exactly
// where the transaction it replaces put it, or whole at the start of one output.
export type Placement = { outpoint: string; sats: PlacedSats[] }

type FlowInput = { outpoint: string; value: bigint }

type LandedSats = Omit<PlacedSats, 'outputIndex'> & { outputIndex: number | null } // null = fee

export const misplacedSatsMessage =
  "Saffron won't sign this: it would move SATS of a protected coin, or of one that may carry inscriptions."

export class MisplacedSatsError extends Error {
  constructor() {
    super(misplacedSatsMessage)
  }
}

export function placementsOf(
  inputs: readonly FlowInput[],
  outputs: readonly { value: bigint }[],
  outpoints: ReadonlySet<string>,
): Placement[] {
  const landed = landedSats(inputs, outputs)

  return inputs.flatMap((input, inputIndex) => {
    const sats = landed[inputIndex] ?? []

    if (!outpoints.has(input.outpoint)) return []
    if (sats.some((stretch) => stretch.outputIndex === null)) throw new MisplacedSatsError()

    return [{ outpoint: input.outpoint, sats: sats as PlacedSats[] }]
  })
}

export function wholePlacement(input: FlowInput, outputIndex: number): Placement {
  return {
    outpoint: input.outpoint,
    sats: [{ outputIndex, offset: 0n, start: 0n, length: input.value }],
  }
}

export function assertPlacements(
  inputs: readonly FlowInput[],
  outputs: readonly { value: bigint }[],
  placements: readonly Placement[],
): void {
  if (placements.length === 0) return

  const landed = landedSats(inputs, outputs)

  for (const { outpoint, sats } of placements) {
    const inputIndex = inputs.findIndex((input) => input.outpoint === outpoint)

    if (inputIndex < 0 || !sameSats(landed[inputIndex] ?? [], sats)) {
      throw new MisplacedSatsError()
    }
  }
}

function landedSats(
  inputs: readonly FlowInput[],
  outputs: readonly { value: bigint }[],
): LandedSats[][] {
  const inputStarts = startsOf(inputs)
  const outputStarts = startsOf(outputs)
  const landed: LandedSats[][] = inputs.map(() => [])

  for (const range of traceSatFlow([...inputs], [...outputs])) {
    const position = (inputStarts[range.inputIndex] ?? 0n) + range.start
    const offset =
      range.outputIndex === null ? 0n : position - (outputStarts[range.outputIndex] ?? 0n)

    landed[range.inputIndex]?.push({
      outputIndex: range.outputIndex,
      offset,
      start: range.start,
      length: range.length,
    })
  }

  return landed
}

function sameSats(landed: readonly LandedSats[], placed: readonly PlacedSats[]): boolean {
  return (
    landed.length === placed.length &&
    landed.every((stretch, at) => {
      const expected = placed[at]

      return (
        expected !== undefined &&
        stretch.outputIndex === expected.outputIndex &&
        stretch.offset === expected.offset &&
        stretch.start === expected.start &&
        stretch.length === expected.length
      )
    })
  )
}

function startsOf(values: readonly { value: bigint }[]): bigint[] {
  let start = 0n

  return values.map(({ value }) => {
    const at = start

    start += value

    return at
  })
}
