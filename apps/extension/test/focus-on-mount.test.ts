import { useFocusOnMount } from '@saffron/ui'
import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, show, showBeforeAFrame } from './popup-render'

function Field() {
  const input = useFocusOnMount<HTMLInputElement>(true)

  return h('input', { ref: input })
}

// linkedom keeps no focus of its own, so the page's focus is what a test's stand-in gave it.
let focused: Element | null = null
let attempts = 0
let shown = true
const { focus } = window.HTMLElement.prototype

beforeEach(() => {
  focused = null
  attempts = 0
  shown = true
  Object.defineProperty(document, 'activeElement', { configurable: true, get: () => focused })
  window.HTMLElement.prototype.focus = function (this: HTMLElement) {
    attempts += 1

    if (shown) focused = this
  }
})

afterEach(async () => {
  vi.useRealTimers()
  await show(null)
  window.HTMLElement.prototype.focus = focus
  Reflect.deleteProperty(document, 'activeElement')
})

describe('a field that takes the focus as its screen mounts', () => {
  it('takes it before a frame is drawn, and is asked no more once it has it', async () => {
    vi.useFakeTimers()
    await showBeforeAFrame(h(Field, {}))

    expect(focused).toBe(screen().querySelector('input'))

    await vi.runAllTimersAsync()

    expect(attempts).toBe(1)
  })

  it('takes it once the page has painted when it was not shown as it mounted, as in a sheet that opens with it', async () => {
    shown = false
    vi.useFakeTimers()
    await showBeforeAFrame(h(Field, {}))

    expect(focused).toBeNull()

    shown = true
    await vi.runAllTimersAsync()

    expect(focused).toBe(screen().querySelector('input'))
  })
})
