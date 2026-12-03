import { chosenClass, trackClass, trackCornerClass } from './choice-classes'

// The segmented switch: segments on a track, the selected one filled. The track's 3px padding
// sets where a sliding thumb sits.
export const segmentTrackClass = `${trackClass} relative flex`
export const segmentClass = `relative flex h-8 items-center justify-center gap-2 text-[13px] font-medium transition-colors ${trackCornerClass}`
export const segmentRaisedClass = `${chosenClass} ${trackCornerClass}`
export const segmentThumbClass = `absolute inset-y-[3px] left-[3px] ${segmentRaisedClass}`

// A thumb one segment wide, for segments that share the track's width.
export function segmentThumbWidth(count: number): string {
  return `calc((100% - 6px) / ${count})`
}
