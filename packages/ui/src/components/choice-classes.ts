// What choices stand on: a sunken track on a hairline. Its 3px padding is how far the chosen one's
// fill stops short of the track's edge, which sets a choice's corners.
export const trackClass = 'sunk rounded-control border border-edge p-[3px]'
export const trackCornerClass = 'rounded-[calc(var(--saffron-radius-control)-3px)]'

// What is chosen among several, wherever it is: the one filled block on its track (`raised` in
// tokens.css). A choice and a segmented switch's thumb take it.
export const chosenClass = 'raised border text-content'

// How every choice on a track looks: the chosen one filled, the others bare, on an unseen edge so
// that choosing one moves nothing.
export function choiceClasses(selected: boolean): string {
  return [
    `transition-colors ${trackCornerClass}`,
    selected ? chosenClass : 'border border-transparent text-content-muted hover:text-content',
  ].join(' ')
}
