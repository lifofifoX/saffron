import type { ComponentChildren } from 'preact'

export type TileTone = 'bitcoin' | 'ordinals'

const tileTones: Record<TileTone, string> = {
  bitcoin: 'bg-bitcoin/12 text-bitcoin ring-bitcoin/25',
  ordinals: 'bg-ordinals/12 text-ordinals ring-ordinals/20',
}

// A square's box, and the size of the mark drawn in it.
export const tileSizes = {
  row: { box: 'size-9', mark: 18 },
  heading: { box: 'size-11', mark: 22 },
  preview: { box: 'size-14', mark: 24 },
}

type MarkTileProps = {
  tone: TileTone
  size?: keyof typeof tileSizes
  children: ComponentChildren
}

// A square in the colour of what it marks, on a hairline of that colour: what a coin holds, or
// whose address a row of the header's copy menu copies.
export function MarkTile({ tone, size = 'row', children }: MarkTileProps) {
  return (
    <span
      class={`flex shrink-0 items-center justify-center overflow-hidden rounded-control ring-1 ring-inset ${tileSizes[size].box} ${tileTones[tone]}`}
      aria-hidden="true"
    >
      {children}
    </span>
  )
}
