import type { TargetedKeyboardEvent, TargetedMouseEvent, TargetedPointerEvent } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { windowPlacement } from '../../window-placement'

// A press must begin on the loaded button. A release carried over from loading cannot approve.
export function useApprovalPress(ready: boolean, onRelocated: () => void) {
  const reviewPlacement = useRef<string | null>(null)
  const needsFreshClick = useRef(false)
  const pressed = useRef<{ id: number; placement: string } | null>(null)
  const spaceAt = useRef<string | null>(null)

  function reset() {
    pressed.current = null
    spaceAt.current = null
  }

  useLayoutEffect(() => {
    reviewPlacement.current = ready ? windowPlacement() : null
    needsFreshClick.current = false
    reset()
  }, [ready])

  useLayoutEffect(() => {
    window.addEventListener('blur', reset)
    document.addEventListener('visibilitychange', reset)
    return () => {
      window.removeEventListener('blur', reset)
      document.removeEventListener('visibilitychange', reset)
    }
  }, [])

  return {
    onPointerCancel: reset,
    onPointerDown(event: TargetedPointerEvent<HTMLButtonElement>) {
      pressed.current = null
      if (event.button !== 0 || event.currentTarget.disabled) return
      pressed.current = { id: event.pointerId, placement: windowPlacement() }
    },
    onPointerUp(event: TargetedPointerEvent<HTMLButtonElement>) {
      // Touch and pen can capture the pointer and receive the release even outside the button.
      if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return
      if (!event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))) {
        pressed.current = null
      }
    },
    // Only moving keyboard focus to the button lets Enter or Space activate it.
    onMouseDown: (event: TargetedMouseEvent<HTMLButtonElement>) => event.preventDefault(),
    onBlur: reset,
    onKeyDown(event: TargetedKeyboardEvent<HTMLButtonElement>) {
      if (event.key !== ' ' && event.key !== 'Enter') return
      if (event.repeat) {
        spaceAt.current = null
        event.preventDefault()
      } else if (event.key === ' ') {
        spaceAt.current = windowPlacement()
      }
    },
    onKeyUp(event: TargetedKeyboardEvent<HTMLButtonElement>) {
      if (event.key !== ' ') return
      if (spaceAt.current !== windowPlacement()) event.preventDefault()
      spaceAt.current = null
    },
    allowsClick(event: MouseEvent) {
      const press = pressed.current
      pressed.current = null
      // Keyboard and assistive activation dispatch a click with no pointer press.
      if (!event.detail) return true
      if (!press || !('pointerId' in event) || press.id !== event.pointerId) return false

      const placement = windowPlacement()
      if (placement !== reviewPlacement.current || placement !== press.placement) {
        reviewPlacement.current = placement
        needsFreshClick.current = true
        onRelocated()
        return false
      }

      // The second click of the interrupted double-click is part of the same gesture.
      return !needsFreshClick.current || event.detail === 1
    },
  }
}
