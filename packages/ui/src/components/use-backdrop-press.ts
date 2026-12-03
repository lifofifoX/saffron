import { useRef } from 'preact/hooks'

type BackdropPress = {
  onPointerDown: (event: PointerEvent) => void
  onPointerUp: (event: PointerEvent) => void
  onClick: (event: MouseEvent) => void
}

// A click on the page under a sheet, which dismisses it. The press must begin and end there: a
// drag that selects a field's text and ends outside the sheet, or one the other way, is a click
// on the sheet as well. And it must be a click of its own: the second click of a double-click
// lands on the page when the first one opened the sheet.
export function useBackdropPress(dismiss: () => void): BackdropPress {
  const beganOnBackdrop = useRef(false)
  const endedOnBackdrop = useRef(false)

  return {
    onPointerDown: (event) => {
      beganOnBackdrop.current = event.target === event.currentTarget
      endedOnBackdrop.current = false
    },
    onPointerUp: (event) => {
      endedOnBackdrop.current = event.target === event.currentTarget
    },
    onClick: (event) => {
      const pressed =
        beganOnBackdrop.current && endedOnBackdrop.current && event.target === event.currentTarget
      const repeated = event.detail > 1

      beganOnBackdrop.current = false
      endedOnBackdrop.current = false

      if (pressed && !repeated) dismiss()
    },
  }
}
