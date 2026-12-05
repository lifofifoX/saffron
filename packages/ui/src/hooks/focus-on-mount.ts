import type { RefObject } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'

// The autofocus attribute only works while the page loads, and screens mount later. The focus
// moves as the screen mounts, not a paint later, so keys typed as it shows land in the field. A
// field in a sheet that opens as it mounts isn't shown until the sheet has opened, which comes
// after, so that one takes the focus once the page has painted.
export function useFocusOnMount<Target extends HTMLElement>(
  enabled: boolean,
): RefObject<Target | null> {
  const target = useRef<Target>(null)

  useLayoutEffect(() => {
    if (enabled) target.current?.focus()
  }, [enabled])

  useEffect(() => {
    if (enabled && document.activeElement !== target.current) target.current?.focus()
  }, [enabled])

  return target
}
