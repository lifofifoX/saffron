import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { windowPlacement } from '../window-placement'

export const settleMilliseconds = 500

type SettledWindow = {
  settled: boolean
  allowsPress: () => boolean // whether the click under way may approve
}

const pressKeys = new Set(['Enter', ' '])

// A send review or removal sheet can put Confirm where the previous button stood. Wait for the
// window to settle so the second click of a double-click or an already held key cannot confirm.
// Moving, resizing or regaining focus starts a fresh wait. Chrome may open a window without
// focus, so the initial wait starts as the confirmation mounts.
export function useSettledWindow(): SettledWindow {
  const [settled, setSettled] = useState(false)
  const settledNow = useRef(false)
  const pressBeganUnsettled = useRef(false)

  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined // set from a wait's start until it unsettles
    let frame = 0
    let blurred = false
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

      if (document.hidden || blurred) return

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
        !settledNow.current || (othersHeld && pressBeganUnsettled.current)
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

    const focus = () => {
      blurred = false
      settleAgain()
    }

    // A key's release goes to whichever window has focus, and a key held across a blur presses
    // nothing here; a pointer's release still comes here.
    const blur = () => {
      blurred = true
      unsettle()
      forgetHeldKeys()
    }

    frame = requestAnimationFrame(watchPlacement)
    window.addEventListener('blur', blur)
    window.addEventListener('focus', focus)
    window.addEventListener('pointerdown', pointerDown, true)
    window.addEventListener('pointerup', pointerUp, true)
    window.addEventListener('pointercancel', pointerUp, true)
    window.addEventListener('keydown', keyDown, true)
    window.addEventListener('keyup', keyUp, true)
    document.addEventListener('visibilitychange', settleAgain)
    settleAgain()

    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      window.removeEventListener('blur', blur)
      window.removeEventListener('focus', focus)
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
