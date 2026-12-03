import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const stylesheet = [
  readFileSync(new URL('../../../packages/ui/src/page-base.css', import.meta.url), 'utf8'),
  readFileSync(new URL('../../../packages/ui/src/tokens.css', import.meta.url), 'utf8'),
  readFileSync(new URL('../src/ui/styles/app.css', import.meta.url), 'utf8'),
].join('\n')

// Graphite sets some tokens over the rest, and leaves the others as they are.
const graphite = readFileSync(
  new URL('../../../packages/ui/src/graphite.css', import.meta.url),
  'utf8',
)

const modes = ['light', 'dark'] as const
const palettes = ['mulberry', 'graphite'] as const

// Colours that stand side by side and mean different things.
const neighbours = [
  // Home's Available dot beside its Pending one.
  { first: '--color-bitcoin', second: '--saffron-warning' },
  // The primary button, which the accent fills, and the destructive one. Max beside a field's
  // error.
  { first: '--saffron-accent', second: '--saffron-danger' },
  // A bitcoin coin's square beside the ticked box before it, in Send's coins.
  { first: '--color-bitcoin', second: '--saffron-accent' },
  // The count of a coin group that shows beside that of one that doesn't.
  { first: '--saffron-content-muted', second: '--saffron-content-faint' },
]

// In OKLab, where a step someone just notices is about 0.02.
const apartAtAGlance = 0.05

function tokenValue(token: string, palette: (typeof palettes)[number]): string {
  const declaration = new RegExp(`${token}: ([^;]+);`)
  const value =
    (palette === 'graphite' ? declaration.exec(graphite)?.[1] : undefined) ??
    declaration.exec(stylesheet)?.[1]

  if (!value) throw new Error(`${token} has no value`)

  return value
}

// A token's colour in one mode and palette, through any token it takes its value from.
function tokenColor(
  token: string,
  mode: (typeof modes)[number],
  palette: (typeof palettes)[number],
): string {
  const value = tokenValue(token, palette)
  const reference = /^var\((--[a-z-]+)\)$/.exec(value)

  if (reference?.[1]) return tokenColor(reference[1], mode, palette)

  const pair = /^light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)$/.exec(value)
  const color = pair?.[mode === 'light' ? 1 : 2]

  if (!color) throw new Error(`${token} is not a light and dark pair of hex colours`)

  return color
}

function linearChannel(hex: string, start: number): number {
  const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255

  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function oklab(hex: string): [number, number, number] {
  const red = linearChannel(hex, 1)
  const green = linearChannel(hex, 3)
  const blue = linearChannel(hex, 5)
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
  const medium = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)

  return [
    0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short,
  ]
}

function distance(first: string, second: string): number {
  const [firstLightness, firstGreenRed, firstBlueYellow] = oklab(first)
  const [secondLightness, secondGreenRed, secondBlueYellow] = oklab(second)

  return Math.hypot(
    firstLightness - secondLightness,
    firstGreenRed - secondGreenRed,
    firstBlueYellow - secondBlueYellow,
  )
}

describe("the extension's palettes", () => {
  for (const palette of palettes) {
    for (const mode of modes) {
      it.each(neighbours)(
        `keeps $first apart from $second in ${palette}, ${mode} mode`,
        ({ first, second }) => {
          expect(
            distance(tokenColor(first, mode, palette), tokenColor(second, mode, palette)),
          ).toBeGreaterThan(apartAtAGlance)
        },
      )
    }
  }
})
