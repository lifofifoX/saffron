import { sendOperation } from '../../messaging/client'

const touchIntervalMilliseconds = 30_000
const activityEvents = ['pointerdown', 'keydown'] as const

let lastTouchAt = 0
let laterTouch: ReturnType<typeof setTimeout> | null = null

export function watchUserActivity(): void {
  for (const type of activityEvents) {
    window.addEventListener(type, reportActivity, { capture: true, passive: true })
  }
}

// Clicks and keys in the page put off auto-lock, at most once per interval. Those inside one are
// reported when it ends, so the deadline never comes sooner after the last of them than it is set
// to.
export function reportActivity(): void {
  const wait = lastTouchAt + touchIntervalMilliseconds - Date.now()

  if (wait > 0) {
    laterTouch ??= setTimeout(touchSession, wait)
    return
  }

  touchSession()
}

// Each pass a Ledger starts puts off auto-lock at once: the time on the device has no page events.
export function touchSession(): void {
  if (laterTouch !== null) clearTimeout(laterTouch)

  laterTouch = null
  lastTouchAt = Date.now()
  sendOperation('session.touch', null).catch(() => undefined)
}
