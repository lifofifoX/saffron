// How a group of rows or a block of text stands apart from the page: a card one flat tone lighter
// than it, on a hairline.
export const groupClass = 'rounded-group border border-edge bg-group'

// A row that fills a group's width and opens or copies something: it lifts under the pointer, and the
// first and last in a list keep the group's corners, so a focus outline isn't cut by them.
export const groupRowClass = [
  'transition-colors hover:bg-content/5 focus-visible:-outline-offset-2',
  '[li:first-child>&]:rounded-t-group [li:last-child>&]:rounded-b-group',
].join(' ')
