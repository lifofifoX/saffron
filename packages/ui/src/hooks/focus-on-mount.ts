import type { RefObject } from 'preact'
import { useEffect, useRef } from 'preact/hooks'

// The autofocus attribute only works while the page loads, and screens mount later.
export function useFocusOnMount<Target extends HTMLElement>(
  enabled: boolean,
): RefObject<Target | null> {
  const target = useRef<Target>(null)

  useEffect(() => {
    if (enabled) target.current?.focus()
  }, [enabled])

  return target
}
