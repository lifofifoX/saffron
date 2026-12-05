import type { RefObject } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

// How far past the edge of what a page shows an element counts as near it: about two rows of
// gallery tiles, so a tile is drawn before a scroll reaches it.
export const nearViewMargin = '250px'

// One shared observer watches every tile in the page, rather than one observer per tile.
const watchers = new WeakMap<Element, () => void>()
let sharedObserver: IntersectionObserver | null = null

function nearViewObserver(): IntersectionObserver {
  sharedObserver ??= new IntersectionObserver(
    (entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue

        const seen = watchers.get(entry.target)

        watchers.delete(entry.target)
        observer.unobserve(entry.target)
        seen?.()
      }
    },
    { rootMargin: nearViewMargin, scrollMargin: nearViewMargin },
  )

  return sharedObserver
}

// Whether the element has come near what its page shows, in the window or in a list that scrolls
// inside it. Once it has, it stays so, until its caller looks again.
export function useNearView<Target extends Element>(): {
  target: RefObject<Target | null>
  near: boolean
  lookAgain: () => void
} {
  const target = useRef<Target>(null)
  const [near, setNear] = useState(false)

  // Watched from the mount, not a paint later, so what is in view is known by the next frame.
  useLayoutEffect(() => {
    const element = target.current

    if (!element || near) return

    const observer = nearViewObserver()

    watchers.set(element, () => setNear(true))
    observer.observe(element)

    return () => {
      watchers.delete(element)
      observer.unobserve(element)
    }
  }, [near])

  return { target, near, lookAgain: () => setNear(false) }
}
