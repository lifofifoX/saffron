import { useLayoutEffect, useRef, useState } from 'preact/hooks'

export const settleMilliseconds = 500

export type SettledWindow = {
  settled: boolean
  allowsPress: () => boolean // whether the click under way may approve
}

const pressKeys = new Set(['Enter', ' '])

function windowPlacement(): string {
  return [window.screenX, window.screenY, window.outerWidth, window.outerHeight].join(' ')
}

// The window opens at a spot a page can predict, at a moment the page picks, so a click or key
// meant for the page can land on Approve: the second click of a double-click, a long press, or
// typing that Tabs onto it and presses Enter. And any other extension, with no permission, can
// move or resize it, which no event here reports, so it could slide a settled Approve under a
// click meant for the page. The window settles once it has been in view a moment with no click or
// key, in one place at one size, and again after each time it loses focus or goes out of view;
// any key but a fresh Enter or Space, a held one's repeats included, starts the wait again
// whenever it comes, and so does a move or resize. A click approves only if its press began once
// the window had settled, still where it settled, and no press still under way began before. It
// doesn't wait for focus to start, since Chrome may open it without. The listeners attach as the
// window renders, before any input can reach Approve.
export function useSettledWindow(acceptingPresses = true): SettledWindow {
  const [settled, setSettled] = useState(false)
  const settledNow = useRef(false)
  const pressBeganUnsettled = useRef(false)
  const accepting = useRef(acceptingPresses)

  accepting.current = acceptingPresses

  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined // set from a wait's start until it unsettles
    let frame = 0
    let placement = windowPlacement()
    const held = new Set<string>() // presses under way: pointers by id, Enter and Space by key

    const unsettle = () => {
      clearTimeout(timer)
      timer = undefined
      settledNow.current = false
      setSettled(false)
    }

    const settleAgain = () => {
      unsettle()

      if (document.hidden) return

      timer = setTimeout(() => {
        settledNow.current = true
        setSettled(true)
      }, settleMilliseconds)
    }

    const moved = () => {
      const now = windowPlacement()

      if (now === placement) return false

      placement = now
      return true
    }

    // Read at every frame the user sees, since a window moved away and back within the wait still
    // moved. One that lost focus or went out of view waits to be back, wherever it moves meanwhile.
    const watchPlacement = () => {
      frame = requestAnimationFrame(watchPlacement)

      if (moved() && timer !== undefined) settleAgain()
    }

    // Read again as a press begins, since a move can land after the last frame.
    const pressed = (press: string) => {
      if (moved()) unsettle()

      const othersHeld = [...held].some((other) => other !== press)

      pressBeganUnsettled.current =
        !settledNow.current || !accepting.current || (othersHeld && pressBeganUnsettled.current)
      held.add(press)

      if (pressBeganUnsettled.current) settleAgain()
    }

    const pointerDown = (event: PointerEvent) => pressed(`pointer ${event.pointerId}`)
    const pointerUp = (event: PointerEvent) => held.delete(`pointer ${event.pointerId}`)

    const keyDown = (event: KeyboardEvent) => {
      const press = `key ${event.key}`

      if (!pressKeys.has(event.key)) {
        settleAgain()
        return
      }

      if (!event.repeat) {
        pressed(press)
        return
      }

      // A held key's repeats, perhaps of a press begun before this window could see it.
      held.add(press)
      pressBeganUnsettled.current = true
      settleAgain()
    }

    const forgetHeldKeys = () => {
      for (const press of held) {
        if (press.startsWith('key ')) held.delete(press)
      }
    }

    // Chrome on macOS has dropped the release of a key let go while Command was held.
    const keyUp = (event: KeyboardEvent) => {
      if (event.key === 'Meta') forgetHeldKeys()
      if (pressKeys.has(event.key)) held.delete(`key ${event.key}`)
    }

    // A key's release goes to whichever window has focus, and a key held across a blur presses
    // nothing here; a pointer's release still comes here.
    const blur = () => {
      unsettle()
      forgetHeldKeys()
    }

    settleAgain()
    frame = requestAnimationFrame(watchPlacement)
    window.addEventListener('blur', blur)
    window.addEventListener('focus', settleAgain)
    window.addEventListener('pointerdown', pointerDown, true)
    window.addEventListener('pointerup', pointerUp, true)
    window.addEventListener('pointercancel', pointerUp, true)
    window.addEventListener('keydown', keyDown, true)
    window.addEventListener('keyup', keyUp, true)
    document.addEventListener('visibilitychange', settleAgain)

    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      window.removeEventListener('blur', blur)
      window.removeEventListener('focus', settleAgain)
      window.removeEventListener('pointerdown', pointerDown, true)
      window.removeEventListener('pointerup', pointerUp, true)
      window.removeEventListener('pointercancel', pointerUp, true)
      window.removeEventListener('keydown', keyDown, true)
      window.removeEventListener('keyup', keyUp, true)
      document.removeEventListener('visibilitychange', settleAgain)
    }
  }, [])

  return {
    settled,
    allowsPress: () => settledNow.current && !pressBeganUnsettled.current,
  }
}
