// A fixed-height 3.5rem row whose offscreen layout and paint are skipped until it nears the view.
// Dropping content-visibility while a control inside holds focus keeps outer focus rings unclipped.
export const deferredRowClass =
  '[&:not(:focus-within)]:[content-visibility:auto] [contain-intrinsic-block-size:3.5rem]'

// The same deferred 3.5rem row, active only once its @container list is wide enough in rem for
// fixed-width controls and amounts to fit at any root font size without paint-containment clipping.
export const deferredWideRowClass =
  '@[18rem]:[&:not(:focus-within)]:[content-visibility:auto] @[18rem]:[contain-intrinsic-block-size:3.5rem]'

// A row of such a list, with its copy mark at its end, and its ⋯ menu where it has one: the one
// that shows is raised, and the rest rise under the pointer.
export function listRowClass(shown: boolean): string {
  return [
    'flex items-center rounded-control pr-1 transition-colors',
    shown ? 'bg-surface-raised' : 'hover:bg-surface-raised',
  ].join(' ')
}

// The button that fills the row up to what stands at its end, and picks it.
export const listRowButtonClass = [
  'flex h-full min-w-0 flex-1 items-center gap-3 px-3 text-left',
  'focus-visible:-outline-offset-1',
].join(' ')
