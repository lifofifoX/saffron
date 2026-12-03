import { deferredRowClass } from '../../../components/list-classes'

// Home's lists are the page: no card holds them. A row is as wide as the page's content and a
// little more, so it lights up under the pointer on a rounded tone of its own with its text in
// line with everything above it.
export const homeListClass = '-mx-2 flex flex-col'

export const homeRowItemClass = `h-14 ${deferredRowClass}`

export const homeRowClass = [
  'flex h-full w-full items-center gap-3 rounded-group px-2 text-left transition-colors',
  'hover:bg-content/5 focus-visible:-outline-offset-2',
].join(' ')
