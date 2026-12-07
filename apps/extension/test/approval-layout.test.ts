import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scrollToEndMessage } from '../src/ui/hooks/review-end'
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
  click as semanticClick,
  show,
  toggleMenu,
} from './popup-render'

const noAction = async () => undefined

function approveButton(): HTMLButtonElement {
  const button = buttonNamed('Approve')

  if (!button) throw new Error('No Approve button')

  return button as HTMLButtonElement
}

function approveIsOn(): boolean {
  return approveButton().getAttribute('aria-disabled') !== 'true'
}

// linkedom supplies a plain Event, so add the fields Chrome sends to a button on a pointer press.
async function pointer(type: string, properties: Partial<PointerEvent> = {}): Promise<void> {
  await act(() => {
    approveButton().dispatchEvent(
      Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), {
        button: 0,
        buttons: type === 'pointerdown' ? 1 : 0,
        isPrimary: true,
        pointerType: 'mouse',
        pointerId: 1,
        detail: type === 'click' ? 1 : 0,
        ...properties,
      }),
    )
  })
}

async function click(clickCount = 1): Promise<void> {
  await pointer('pointerdown')
  await pointer('pointerup')
  await pointer('click', { detail: clickCount })
}

async function keyEvent(type: 'keydown' | 'keyup', key: string, repeat = false): Promise<Event> {
  const event = Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), {
    key,
    repeat,
  })
  await act(() => {
    approveButton().dispatchEvent(event)
  })
  return event
}

async function showLayout(
  origin = 'https://site.example',
  approve = noAction,
  reject = noAction,
  ready = true,
): Promise<void> {
  await show(
    h(ApprovalLayout, {
      origin,
      title: 'Sign PSBT',
      approveLabel: 'Approve',
      walletId: 'first',
      ready,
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

// A request taller than its window, at its top.
async function showLongRequest(approve = noAction, reject = noAction): Promise<void> {
  await showLayout(undefined, approve, reject)
  measure({ scrollHeight: 2_000, clientHeight: 500 })
  await scrollTo(0)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(async () => {
  await show(null)
  vi.useRealTimers()
})

describe('the approval window', () => {
  it('accepts the first click with a stationary pointer on a ready button', async () => {
    const approve = vi.fn(noAction)
    await showLayout(undefined, approve)

    expect(approveIsOn()).toBe(true)
    await click()
    expect(approve).toHaveBeenCalledOnce()
  })

  it('takes its placement when approval becomes available', async () => {
    const approve = vi.fn(noAction)
    const originalX = window.screenX
    try {
      await showLayout(undefined, approve, noAction, false)
      Object.assign(window, { screenX: originalX + 40 })
      await showLayout(undefined, approve)
      await click()
      expect(approve).toHaveBeenCalledOnce()
    } finally {
      Object.assign(window, { screenX: originalX })
    }
  })

  it.each(['screenX', 'screenY', 'outerWidth', 'outerHeight'] as const)(
    'refuses the first click sequence after %s changes before pointerdown',
    async (measure) => {
      const approve = vi.fn(noAction)
      const original = window[measure]
      try {
        await showLayout(undefined, approve)
        Object.assign(window, { [measure]: original + 40 })

        await click()
        await click(2)
        await click(3)
        expect(approve).not.toHaveBeenCalled()

        await click()
        expect(approve).toHaveBeenCalledOnce()
      } finally {
        Object.assign(window, { [measure]: original })
      }
    },
  )

  it.each(['screenX', 'screenY', 'outerWidth', 'outerHeight'] as const)(
    'refuses a click if %s changes during the press, then accepts a fresh press',
    async (measure) => {
      const approve = vi.fn(noAction)
      const original = window[measure]
      try {
        await showLayout(undefined, approve)
        await pointer('pointerdown')
        Object.assign(window, { [measure]: original + 40 })
        await pointer('pointerup')
        await pointer('click')
        await click(2)
        expect(approve).not.toHaveBeenCalled()

        await click()
        expect(approve).toHaveBeenCalledOnce()
      } finally {
        Object.assign(window, { [measure]: original })
      }
    },
  )

  it.each(['pointercancel', 'blur'])('discards a pending press on %s', async (interruption) => {
    const approve = vi.fn(noAction)
    await showLayout(undefined, approve)
    await pointer('pointerdown')
    if (interruption === 'pointercancel') {
      await pointer('pointercancel')
    } else {
      window.dispatchEvent(new window.Event('blur'))
      window.dispatchEvent(new window.Event('focus'))
    }
    await pointer('pointerup')
    await pointer('click')
    expect(approve).not.toHaveBeenCalled()

    await click()
    expect(approve).toHaveBeenCalledOnce()
  })

  it('checks that the click is from the pointer that began the press', async () => {
    const approve = vi.fn(noAction)
    await showLayout(undefined, approve)
    await pointer('pointerdown')
    await pointer('pointerup')
    await pointer('click', { pointerId: 2 })
    expect(approve).not.toHaveBeenCalled()
  })

  it.each(['touch', 'pen'])(
    'checks where a captured %s press ends before its click',
    async (pointerType) => {
      const approve = vi.fn(noAction)
      await showLayout(undefined, approve)
      const inside = { pointerType, clientX: 100, clientY: 50 }
      const outside = { pointerType, clientX: 100, clientY: 150 }
      // linkedom has no hit testing. The first point is on Approve and the second is on the page.
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: (x: number, y: number) =>
          x === inside.clientX && y === inside.clientY ? approveButton() : screen(),
      })

      try {
        await pointer('pointerdown', inside)
        await pointer('pointerup', outside)
        await pointer('pointerleave', outside)
        await pointer('click', outside)
        expect(approve).not.toHaveBeenCalled()

        await pointer('pointerdown', inside)
        await pointer('pointerup', inside)
        // Chrome releases implicit capture and sends pointerleave before the click.
        await pointer('pointerleave', inside)
        await pointer('click', inside)
        expect(approve).toHaveBeenCalledOnce()
      } finally {
        Reflect.deleteProperty(document, 'elementFromPoint')
      }
    },
  )

  it.each(['Enter', ' '])('cancels repeated activation keys (%s)', async (key) => {
    await showLayout()
    expect((await keyEvent('keydown', key, true)).defaultPrevented).toBe(true)
  })

  it('cancels a Space release unless the press began on Approve', async () => {
    await showLayout()
    expect((await keyEvent('keyup', ' ')).defaultPrevented).toBe(true)
    expect((await keyEvent('keydown', ' ')).defaultPrevented).toBe(false)
    expect((await keyEvent('keyup', ' ')).defaultPrevented).toBe(false)
  })

  it('accepts a semantic click on a ready button immediately', async () => {
    const approve = vi.fn(noAction)
    await showLayout(undefined, approve)
    await semanticClick(approveButton())
    expect(approve).toHaveBeenCalledOnce()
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

  // Saffron signs only what the review showed, and no order fits every request on one screen.
  it('refuses Approve while the end of a long request is off screen, and says to scroll', async () => {
    const approve = vi.fn(noAction)

    await showLongRequest(approve)
    await click()
    await semanticClick(approveButton())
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
