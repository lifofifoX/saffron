import type { RefObject } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

// How far short of its end a scroll may stop: Chrome scrolls by fractions of a pixel when zoomed.
const endSlackPixels = 2

// What a review says until its end is on screen, in the words of the button it holds back.
export function scrollToEndMessage(action: 'approve' | 'send' | 'sign'): string {
  return `Scroll to the end to ${action}.`
}

export type ReviewEnd = {
  area: RefObject<HTMLElement | null> // the review's scrolling area
  content: RefObject<HTMLDivElement | null> // what it scrolls
  shown: boolean
  allowsPress: () => boolean // whether the end is on screen as the press comes
}

function endShown(area: HTMLElement): boolean {
  return area.scrollTop + area.clientHeight >= area.scrollHeight - endSlackPixels
}

// Saffron signs only what the review showed, and a part never on screen wasn't shown, so an
// approval window's Approve and Review's Confirm act only while the end of the review is on
// screen, measured as it is pressed; a review that fits needs no scroll. Nothing is kept:
// scrolling back, content that grows or a smaller window closes it again. What the button shows
// follows each scroll, and each resize a frame later, but only the press's own measure decides.
export function useReviewEnd(): ReviewEnd {
  const area = useRef<HTMLElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)

  useLayoutEffect(() => {
    const scroller = area.current
    const scrolled = content.current

    if (!scroller || !scrolled) throw new Error('The review has no scrolling area')

    let frame: number | null = null
    const measure = () => setShown(endShown(scroller))
    // A resize is measured in the frame after it. The line that says to scroll takes room from
    // the review, so a measure made as the resize is handed over would resize what is watched,
    // which Chrome reports as an error of the page.
    const measureNextFrame = () => {
      frame ??= requestAnimationFrame(() => {
        frame = null
        measure()
      })
    }
    const resizes = new ResizeObserver(measureNextFrame)

    measure()
    scroller.addEventListener('scroll', measure, { passive: true })
    resizes.observe(scroller)
    resizes.observe(scrolled)

    return () => {
      scroller.removeEventListener('scroll', measure)
      resizes.disconnect()

      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [])

  return {
    area,
    content,
    shown,
    allowsPress: () => {
      const allowed = area.current !== null && endShown(area.current)

      setShown(allowed)

      return allowed
    },
  }
}
