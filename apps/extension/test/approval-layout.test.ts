import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scrollToEndMessage } from '../src/ui/hooks/review-end'
import { settleMilliseconds } from '../src/ui/hooks/settled-window'
import { ApprovalLayout } from '../src/ui/pages/approve/approval-layout'
import {
  buttonLabelled,
  buttonNamed,
  focusedDuring,
  frameMilliseconds,
  handResize,
  menuItemNamed,
  resized,
  screen,
  show,
  toggleMenu,
} from './popup-render'

type WindowMeasure = 'screenX' | 'screenY' | 'outerWidth' | 'outerHeight'

const noAction = async () => undefined

function approveButton(): HTMLButtonElement {
  const button = buttonNamed('Approve')

  if (!button) throw new Error('No Approve button')

  return button as HTMLButtonElement
}

// Off, though still in the tab order, until the window settles.
function approveIsOn(): boolean {
  return approveButton().getAttribute('aria-disabled') !== 'true'
}

async function windowEvent(name: 'blur' | 'focus' | 'pointerdown' | 'pointerup'): Promise<void> {
  await act(() => {
    window.dispatchEvent(new window.Event(name))
  })
}

// linkedom has no KeyboardEvent, so the key rides on a plain event.
async function press(key: string, repeat = false): Promise<void> {
  await act(() => {
    window.dispatchEvent(Object.assign(new window.Event('keydown'), { key, repeat }))
  })
}

async function release(key: string): Promise<void> {
  await act(() => {
    window.dispatchEvent(Object.assign(new window.Event('keyup'), { key }))
  })
}

async function click(): Promise<void> {
  await windowEvent('pointerdown')
  await clickApprove()
}

async function clickApprove(): Promise<void> {
  await act(() => {
    approveButton().dispatchEvent(new window.Event('click'))
  })
}

// Another extension moving or resizing the window, which no event tells the page of.
function changeWindow(measure: WindowMeasure, pixels: number): void {
  Object.assign(window, { [measure]: window[measure] + pixels })
}

async function waitFor(milliseconds: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

async function showLayout(
  origin = 'https://site.example',
  approve = noAction,
  reject = noAction,
): Promise<void> {
  await show(
    h(ApprovalLayout, {
      origin,
      title: 'Sign PSBT',
      approveLabel: 'Approve',
      walletId: 'first',
      actions: { approve, reject },
    }),
  )
}

type Geometry = { scrollHeight?: number; clientHeight?: number; scrollTop?: number }

function requestArea(): Element {
  const area = screen().querySelector('main')

  if (!area) throw new Error('No scrolling area')

  return area
}

// linkedom lays nothing out, so the test gives the request's scrolling area its measures.
function measure(geometry: Geometry): void {
  Object.assign(requestArea(), geometry)
}

async function scrollTo(scrollTop: number): Promise<void> {
  measure({ scrollTop })
  await act(() => {
    requestArea().dispatchEvent(new window.Event('scroll'))
  })
}

function asksToScroll(): boolean {
  return (
    screen().querySelector('footer')?.textContent?.includes(scrollToEndMessage('approve')) ?? false
  )
}

// A request taller than its window, at its top, once the window has settled.
async function showLongRequest(approve = noAction, reject = noAction): Promise<void> {
  await showLayout(undefined, approve, reject)
  await waitFor(settleMilliseconds)
  measure({ scrollHeight: 2_000, clientHeight: 500 })
  await scrollTo(0)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(async () => {
  await show(null)
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'hidden')
})

describe('the approval window', () => {
  it('waits while the user keeps clicking, so lured fast clicks never land on Approve', async () => {
    const approve = vi.fn(noAction)

    await showLayout(undefined, approve)

    for (let clicks = 0; clicks < 10; clicks += 1) {
      await waitFor(120)
      await click()
      expect(approveIsOn()).toBe(false)
    }

    expect(approve).not.toHaveBeenCalled()

    await waitFor(settleMilliseconds)
    expect(approveIsOn()).toBe(true)

    await click()
    expect(approve).toHaveBeenCalledTimes(1)
  })

  it('refuses a click whose press began before it settled, however long it was held', async () => {
    const approve = vi.fn(noAction)

    await showLayout(undefined, approve)
    await waitFor(100)
    await windowEvent('pointerdown')
    await windowEvent('blur')
    await windowEvent('focus')
    await waitFor(settleMilliseconds * 4)
    expect(approveIsOn()).toBe(true)

    await clickApprove()
    expect(approve).not.toHaveBeenCalled()

    await click()
    expect(approve).toHaveBeenCalledTimes(1)
  })

  it('waits again after any key but Enter or Space, so typing can’t Tab onto Approve and press it', async () => {
    const approve = vi.fn(noAction)

    await showLayout(undefined, approve)
    await waitFor(settleMilliseconds)
    expect(approveIsOn()).toBe(true)

    await press('a')
    expect(approveIsOn()).toBe(false)

    await waitFor(settleMilliseconds)
    await press('Tab')
    await press('Enter')
    await clickApprove()
    expect(approve).not.toHaveBeenCalled()

    await waitFor(settleMilliseconds - 1)
    expect(approveIsOn()).toBe(false)

    await waitFor(1)
    await press('Enter')
    await clickApprove()
    expect(approve).toHaveBeenCalledTimes(1)
  })

  it('refuses a press begun before it settled, though a fresh key came while it was held', async () => {
    const approve = vi.fn(noAction)

    await showLayout(undefined, approve)
    await waitFor(100)
    await windowEvent('pointerdown')
    await waitFor(settleMilliseconds * 2)

    for (const key of ['Enter', ' ']) {
      await press(key)
      await release(key)
      await waitFor(settleMilliseconds)
    }

    await windowEvent('pointerup')
    await clickApprove()
    expect(approve).not.toHaveBeenCalled()

    await waitFor(settleMilliseconds)
    await click()
    expect(approve).toHaveBeenCalledTimes(1)
  })

  it('forgets a key whose release Chrome dropped once Command is let go', async () => {
    const approve = vi.fn(noAction)

    await showLayout(undefined, approve)
    await waitFor(100)
    await press('Enter')
    await release('Meta')
    await waitFor(settleMilliseconds)
    await click()
    expect(approve).toHaveBeenCalledTimes(1)
  })

  it('refuses a held Enter or Space whose repeats come once it settled', async () => {
    const approve = vi.fn(noAction)

    await showLayout(undefined, approve)
    await waitFor(settleMilliseconds)

    for (const key of ['Enter', ' ']) {
      await press('Tab')
      await press(key)
      await waitFor(settleMilliseconds * 2)
      await press(key, true)
      await clickApprove()
      expect(approve).not.toHaveBeenCalled()
    }
  })

  it("never takes focus from a click, so a refused one can't leave Enter or Space on it", async () => {
    const pressDown = new window.Event('mousedown', { cancelable: true })

    await showLayout()
    approveButton().dispatchEvent(pressDown)
    expect(pressDown.defaultPrevented).toBe(true)
  })

  it("keeps a problem above the buttons, where a long view can't push it out of sight", async () => {
    await show(
      h(ApprovalLayout, {
        origin: 'https://site.example',
        title: 'Send',
        approveLabel: 'Send',
        walletId: 'first',
        problem: 'This send expired. Reject this request, then ask the site again.',
        actions: { approve: noAction, reject: noAction },
      }),
    )

    expect(screen().querySelector('footer')?.textContent).toContain('This send expired.')
    expect(screen().querySelector('main')?.textContent).not.toContain('This send expired.')
  })

  // A refusal can quote what a site sent, so however long the notices are, Reject stays in reach.
  it('scrolls the notices in an area of their own, which the buttons stay out of', async () => {
    const problem = `Input 0 isn't at ${'bcrt1q'.repeat(2_000)}`

    await show(
      h(ApprovalLayout, {
        origin: 'https://site.example',
        title: 'Request refused',
        approveLabel: null,
        walletId: null,
        status: 'Confirm on the Ledger.',
        problem,
        actions: {
          approve: noAction,
          reject: () => Promise.reject(new Error('This request is no longer waiting.')),
        },
      }),
    )
    await act(async () => {
      buttonNamed('Reject')?.dispatchEvent(new window.Event('click'))
    })

    const notices = screen().querySelector('[data-testid="approval-notices"]')
    const classes = notices?.getAttribute('class')?.split(' ') ?? []

    expect(notices?.textContent).toContain(problem)
    expect(notices?.textContent).toContain('Confirm on the Ledger.')
    expect(notices?.textContent).toContain('This request is no longer waiting.')
    expect(classes).toEqual(expect.arrayContaining(['max-h-40', 'overflow-y-auto', 'break-words']))
    expect(notices?.querySelector('button')).toBeNull()
    expect(buttonNamed('Reject')).toBeDefined()
    expect(buttonLabelled('More reject options')).toBeDefined()
    expect(
      menuItemNamed('More reject options', 'Reject, and pause this site for a minute'),
    ).toBeDefined()
  })

  it('turns Approve on only once it has been in view a moment, and again after each blur', async () => {
    await showLayout()

    expect(approveIsOn()).toBe(false)

    await waitFor(settleMilliseconds - 1)
    expect(approveIsOn()).toBe(false)

    await waitFor(1)
    expect(approveIsOn()).toBe(true)

    await windowEvent('blur')
    expect(approveIsOn()).toBe(false)

    await waitFor(settleMilliseconds)
    expect(approveIsOn()).toBe(false)

    await windowEvent('focus')
    await waitFor(settleMilliseconds - 1)
    expect(approveIsOn()).toBe(false)

    await waitFor(1)
    expect(approveIsOn()).toBe(true)
  })

  it('waits again once it is back in view', async () => {
    await showLayout()
    await waitFor(settleMilliseconds)

    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    await act(() => {
      document.dispatchEvent(new window.Event('visibilitychange'))
    })
    await waitFor(settleMilliseconds)
    expect(approveIsOn()).toBe(false)

    Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    await act(() => {
      document.dispatchEvent(new window.Event('visibilitychange'))
    })
    expect(approveIsOn()).toBe(false)

    await waitFor(settleMilliseconds)
    expect(approveIsOn()).toBe(true)
  })

  // A move can land after the page's last frame, so a press reads where the window is.
  it('refuses a click that follows at once on a settled window that moved, and waits again', async () => {
    for (const measure of ['screenX', 'screenY'] as const) {
      const approve = vi.fn(noAction)

      await showLayout(undefined, approve)
      await waitFor(settleMilliseconds)
      expect(approveIsOn()).toBe(true)

      changeWindow(measure, 300)
      await click()
      expect(approve).not.toHaveBeenCalled()
      expect(approveIsOn()).toBe(false)

      await waitFor(settleMilliseconds)
      await click()
      expect(approve).toHaveBeenCalledTimes(1)

      await show(null)
    }
  })

  it('refuses a click that follows at once on a settled window that changed size, and waits again', async () => {
    for (const measure of ['outerWidth', 'outerHeight'] as const) {
      const approve = vi.fn(noAction)

      await showLayout(undefined, approve)
      await waitFor(settleMilliseconds)
      expect(approveIsOn()).toBe(true)

      changeWindow(measure, -120)
      await click()
      expect(approve).not.toHaveBeenCalled()
      expect(approveIsOn()).toBe(false)

      await waitFor(settleMilliseconds)
      await click()
      expect(approve).toHaveBeenCalledTimes(1)

      await show(null)
    }
  })

  it('turns Approve off at the next frame once a settled window moves', async () => {
    await showLayout()
    await waitFor(settleMilliseconds)
    changeWindow('screenX', -40)
    await waitFor(frameMilliseconds)
    expect(approveIsOn()).toBe(false)

    await waitFor(settleMilliseconds)
    expect(approveIsOn()).toBe(true)
  })

  it('waits 500 ms again from a move partway through the wait, seen at the next frame', async () => {
    await showLayout()
    await waitFor(200)
    changeWindow('screenY', 300)
    await waitFor(settleMilliseconds - 200)
    expect(approveIsOn()).toBe(false)

    await waitFor(200 + frameMilliseconds)
    expect(approveIsOn()).toBe(true)
  })

  it("doesn't settle on the first wait's time once moved away and back within it", async () => {
    const approve = vi.fn(noAction)

    await showLayout(undefined, approve)
    await waitFor(100)
    changeWindow('screenX', 500)
    await waitFor(frameMilliseconds)
    changeWindow('screenX', -500)
    await waitFor(settleMilliseconds - 100 - frameMilliseconds)
    expect(approveIsOn()).toBe(false)

    await click()
    expect(approve).not.toHaveBeenCalled()

    await waitFor(settleMilliseconds)
    await click()
    expect(approve).toHaveBeenCalledTimes(1)
  })

  it('keeps waiting for focus while a window that lost it moves', async () => {
    await showLayout()
    await waitFor(settleMilliseconds)
    await windowEvent('blur')
    changeWindow('screenX', 300)
    await waitFor(settleMilliseconds + frameMilliseconds)
    expect(approveIsOn()).toBe(false)

    await windowEvent('focus')
    await waitFor(settleMilliseconds)
    expect(approveIsOn()).toBe(true)
  })

  it('stops waiting when it closes', async () => {
    await showLayout()
    await show(null)

    expect(vi.getTimerCount()).toBe(0)
  })

  // Saffron signs only what the review showed, and no order fits every request on one screen.
  it('refuses Approve while the end of a long request is off screen, and says to scroll', async () => {
    const approve = vi.fn(noAction)

    await showLongRequest(approve)
    await click()
    await press('Enter')
    await clickApprove()
    await scrollTo(1_000)
    await click()

    expect(approve).not.toHaveBeenCalled()
    expect(approveIsOn()).toBe(false)
    expect(asksToScroll()).toBe(true)
  })

  it('approves once the end of the request is on screen, to within a pixel or two', async () => {
    const approve = vi.fn(noAction)

    await showLongRequest(approve)
    await click()
    expect(approve).not.toHaveBeenCalled()

    await scrollTo(1_499)

    expect(approveIsOn()).toBe(true)
    expect(asksToScroll()).toBe(false)

    await click()
    expect(approve).toHaveBeenCalledTimes(1)
  })

  it('approves a request that fits with no scroll', async () => {
    const approve = vi.fn(noAction)

    await showLayout(undefined, approve)
    await waitFor(settleMilliseconds)
    measure({ scrollHeight: 400, clientHeight: 500 })
    await resized()

    expect(approveIsOn()).toBe(true)
    expect(asksToScroll()).toBe(false)

    await click()
    expect(approve).toHaveBeenCalledTimes(1)
  })

  it('closes again when the request grows, the window shrinks or it scrolls back', async () => {
    const approve = vi.fn(noAction)

    await showLongRequest(approve)
    await scrollTo(1_500)
    expect(approveIsOn()).toBe(true)

    // Measured as it is pressed, before anything says the request grew.
    measure({ scrollHeight: 3_000 })
    await click()
    expect(approve).not.toHaveBeenCalled()
    expect(asksToScroll()).toBe(true)

    await scrollTo(2_500)
    expect(approveIsOn()).toBe(true)

    measure({ clientHeight: 400 })
    await resized()
    expect(approveIsOn()).toBe(false)

    await scrollTo(2_600)
    expect(approveIsOn()).toBe(true)

    await scrollTo(0)
    expect(approveIsOn()).toBe(false)

    await click()
    expect(approve).not.toHaveBeenCalled()
  })

  it('measures a resize in the frame after it, not as the browser hands it over', async () => {
    await showLongRequest()
    await scrollTo(1_500)
    measure({ clientHeight: 400 })
    await handResize()

    expect(asksToScroll()).toBe(false)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(frameMilliseconds)
    })

    expect(asksToScroll()).toBe(true)
  })

  it('rejects, and rejects and pauses the site, at any scroll', async () => {
    const reject = vi.fn(noAction)

    await showLongRequest(noAction, reject)
    await act(() => {
      buttonNamed('Reject')?.dispatchEvent(new window.Event('click'))
    })
    await show(null)

    expect(reject).toHaveBeenCalledTimes(1)
    expect(reject).toHaveBeenLastCalledWith(false)

    reject.mockClear()
    await showLongRequest(noAction, reject)
    await act(() => {
      menuItemNamed(
        'More reject options',
        'Reject, and pause this site for a minute',
      )?.dispatchEvent(new window.Event('click'))
    })
    await show(null)

    expect(reject).toHaveBeenCalledTimes(1)
    expect(reject).toHaveBeenLastCalledWith(true)
  })

  it('focuses the pause item when the Reject menu opens, and closes it while working', async () => {
    const pending = Promise.withResolvers<undefined>()

    await showLayout(undefined, () => pending.promise)
    await waitFor(settleMilliseconds)

    const trigger = buttonLabelled('More reject options')
    const pauseItem = menuItemNamed(
      'More reject options',
      'Reject, and pause this site for a minute',
    )
    const menu = screen().querySelector('[role="menu"][aria-label="More reject options"]')
    let closes = 0

    Object.assign(menu ?? {}, {
      hidePopover() {
        closes += 1
      },
    })

    expect(trigger?.getAttribute('aria-expanded')).toBe('false')

    const focused = await focusedDuring(() => toggleMenu('More reject options', 'open'))

    expect(trigger?.getAttribute('aria-expanded')).toBe('true')
    expect(focused).toEqual([pauseItem])

    await click()

    expect(closes).toBe(1)
    expect(trigger?.disabled).toBe(true)
    expect(pauseItem?.disabled).toBe(true)

    await act(async () => {
      pending.resolve(undefined)
      await pending.promise
    })
  })

  // A notice that comes while approving, such as a Ledger's, makes the footer taller and can push
  // the end off screen, where a prompt to scroll would speak over the device's.
  it("doesn't ask to scroll while an approval is under way", async () => {
    const pending = Promise.withResolvers<undefined>()

    await showLongRequest(() => pending.promise)
    await scrollTo(1_500)
    await click()
    measure({ clientHeight: 400 })
    await act(() => resized())

    expect(asksToScroll()).toBe(false)

    await act(async () => {
      pending.resolve(undefined)
      await pending.promise
    })
  })

  // A name with no spaces would otherwise run off to the side, where the scroll's measure
  // doesn't look.
  it('breaks long words in a request', async () => {
    await showLayout()

    expect(screen().querySelector('main main > div')?.getAttribute('class')).toContain(
      'break-words',
    )
  })

  it('names the whole origin, so a long one still shows the domain that owns it', async () => {
    const origin = 'https://market.example.secure-wallet-verification-portal.com'

    await showLayout(origin)

    const shown = screen().querySelector('[data-testid="approval-origin"]')

    expect(shown?.textContent).toBe(origin)
    expect(shown?.getAttribute('class')).toContain('break-all')
    expect(shown?.getAttribute('class')).not.toContain('truncate')
  })
})
