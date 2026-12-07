import type { TargetedKeyboardEvent, TargetedMouseEvent, TargetedPointerEvent } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { windowPlacement } from '../../window-placement'

// A site chooses when the review opens. A stationary pointer or a press carried over from the
// loading screen must not activate the button that appears under it.
export function useApprovalPress() {
  const approachedAt = useRef<string | null>(null)
  const pressed = useRef<{ id: number; placement: string } | null>(null)
  const spaceAt = useRef<string | null>(null)

  function reset() {
    approachedAt.current = null
    pressed.current = null
    spaceAt.current = null
  }

  useLayoutEffect(() => {
    window.addEventListener('blur', reset)
    document.addEventListener('visibilitychange', reset)
    return () => {
      window.removeEventListener('blur', reset)
      document.removeEventListener('visibilitychange', reset)
    }
  }, [])

  return {
    onPointerMove(event: TargetedPointerEvent<HTMLButtonElement>) {
      if (event.pointerType === 'mouse' && (event.movementX || event.movementY)) {
        approachedAt.current = windowPlacement()
      }
    },
    onPointerLeave() {
      // Touch leaves after pointerup, before its click.
      approachedAt.current = null
    },
    onPointerCancel: reset,
    onPointerDown(event: TargetedPointerEvent<HTMLButtonElement>) {
      const placement = windowPlacement()
      pressed.current = null
      if (event.button !== 0 || event.currentTarget.disabled) return
      if (event.pointerType === 'mouse' && approachedAt.current !== placement) return
      pressed.current = { id: event.pointerId, placement }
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
      return (
        press !== null &&
        'pointerId' in event &&
        press.id === event.pointerId &&
        press.placement === windowPlacement()
      )
    },
  }
}
