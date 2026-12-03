import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { AppState } from '../src/shared/wallet-types'
import { appState } from '../src/ui/stores/app'
import { currentScreen, navigate, resetTo } from '../src/ui/stores/navigation'
import {
  clearStall,
  markFailure,
  markStalled,
  stalledInscriptions,
} from '../src/ui/stores/stalled-inscriptions'
import {
  createSvgDraws,
  rendererCheckLimit,
  type SvgDraw,
  svgDrawDeadline,
  svgStallLimit,
} from '../src/ui/stores/svg-draws'
import { serve, walletState } from './popup-render'

type Frame = { window: Window; draw: SvgDraw; started: () => boolean }

function frame(inscriptionId: string | null, done = () => {}): Frame {
  const window = {} as Window
  let started = false

  return {
    window,
    draw: {
      inscriptionId,
      start: () => {
        started = true
        return window
      },
      done,
    },
    started: () => started,
  }
}

function page() {
  const events: string[] = []
  const probes: Frame[] = []
  const draws = createSvgDraws({
    removeFrames: async () => {
      events.push('remove')
    },
    mark: (inscriptionId) => events.push(`mark ${inscriptionId}`),
    frameAgain: () => events.push('frame again'),
    probe: () => {
      const probe = frame(null, () => events.push('probe removed'))

      probes.push(probe)

      return probe.draw
    },
    stop: () => events.push('stop'),
  })
  const shown = new AbortController().signal
  const request = (inscriptionId: string) => {
    const requested = frame(inscriptionId)

    draws.request(requested.draw, shown)

    return requested
  }
  const answer = (from: Frame) => draws.receive({ source: from.window, data: 'finished' })
  const stall = async (inscriptionId: string) => {
    request(inscriptionId)
    await vi.advanceTimersByTimeAsync(svgDrawDeadline)
  }

  return { draws, events, probes, request, answer, stall }
}

function lastOf(probes: Frame[]): Frame {
  const probe = probes.at(-1)

  if (!probe) throw new Error('No built-in SVG was drawn')

  return probe
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("a page's SVG draws", () => {
  it('draws one at a time, the next once the one in flight answers', () => {
    const { request, answer } = page()
    const first = request('first')
    const second = request('second')

    expect(first.started()).toBe(true)
    expect(second.started()).toBe(false)

    answer(first)

    expect(second.started()).toBe(true)
  })

  it('ignores a message from another window without reading it, and one with anything but the fixed answer', async () => {
    const { draws, events, request } = page()
    const first = request('first')
    const second = request('second')
    const unread = {
      source: second.window,
      get data(): unknown {
        throw new Error('Read a message from another window')
      },
    }

    draws.receive(unread)
    draws.receive({ source: {}, data: 'finished' })
    draws.receive({ source: first.window, data: 'finished ' })
    draws.receive({ source: first.window, data: { finished: true } })
    draws.receive({ source: first.window, data: ['finished'] })

    expect(second.started()).toBe(false)

    await vi.advanceTimersByTimeAsync(svgDrawDeadline)

    expect(events).toContain('mark first')
    expect(second.started()).toBe(false)
  })

  it('blames the one in flight at the deadline: removes every frame, marks it, and draws a built-in SVG before any frame is made again', async () => {
    const { events, probes, request, answer } = page()
    const first = request('first')

    vi.advanceTimersByTime(svgDrawDeadline - 1)
    answer(first)

    request('second')

    const third = request('third')

    vi.advanceTimersByTime(svgDrawDeadline - 1)

    expect(events).toEqual([])

    await vi.advanceTimersByTimeAsync(1)

    expect(events).toEqual(['remove', 'mark second'])
    expect(probes).toHaveLength(1)
    expect(lastOf(probes).started()).toBe(true)
    expect(third.started()).toBe(false)
  })

  it('frames the page again, and draws SVGs again, only once a built-in SVG has drawn in a fresh frame', async () => {
    const { events, probes, request, answer, stall } = page()

    await stall('hostile')

    const early = request('early')

    expect(early.started()).toBe(false)

    answer(lastOf(probes))

    expect(events).toEqual(['remove', 'mark hostile', 'probe removed', 'frame again'])

    const framedAgain = request('framed again')

    expect(early.started()).toBe(true)
    expect(framedAgain.started()).toBe(false)

    answer(early)

    expect(framedAgain.started()).toBe(true)
  })

  it('draws the built-in SVG in another fresh frame each time one misses, since a stalled renderer can outlive its frames', async () => {
    const { events, probes, answer, stall } = page()

    await stall('hostile')
    await vi.advanceTimersByTimeAsync(svgDrawDeadline * 3)

    expect(probes).toHaveLength(4)
    expect(events).not.toContain('frame again')
    expect(events).not.toContain('stop')

    answer(lastOf(probes))

    expect(events.slice(-2)).toEqual(['probe removed', 'frame again'])
    expect(events.filter((event) => event.startsWith('mark'))).toEqual(['mark hostile'])
  })

  it('marks nothing more, and draws no SVG again, when no built-in SVG draws; images and text are framed again', async () => {
    const { events, probes, request, stall } = page()

    await stall('hostile')
    await vi.advanceTimersByTimeAsync(svgDrawDeadline * rendererCheckLimit)

    const later = request('later')

    await vi.advanceTimersByTimeAsync(svgDrawDeadline * 2)

    expect(probes).toHaveLength(rendererCheckLimit)
    expect(events.filter((event) => event.startsWith('mark'))).toEqual(['mark hostile'])
    expect(events.slice(-2)).toEqual(['stop', 'frame again'])
    expect(later.started()).toBe(false)
  })

  it('draws no more SVGs in a page that has stalled too often, though its images and text are framed again', async () => {
    const { events, probes, request, answer, stall } = page()

    for (let stalled = 1; stalled < svgStallLimit; stalled += 1) {
      await stall(`hostile ${stalled}`)
      answer(lastOf(probes))
    }

    expect(events).not.toContain('stop')

    await stall('one too many')
    answer(lastOf(probes))

    expect(events.slice(-4)).toEqual(['mark one too many', 'probe removed', 'stop', 'frame again'])

    const later = request('later')

    expect(later.started()).toBe(false)
  })

  it('drops a frame that leaves before its turn', () => {
    const { draws, events, probes, request, answer } = page()
    const first = request('first')
    const leaving = frame('leaving')
    const left = new AbortController()

    draws.request(leaving.draw, left.signal)
    left.abort()

    const third = request('third')

    answer(first)

    expect(leaving.started()).toBe(false)
    expect(third.started()).toBe(true)
    expect(probes).toHaveLength(0)
    expect(events).toEqual([])
  })

  it('draws a built-in SVG when the frame in flight leaves, and blames nothing once that one has drawn', async () => {
    const { draws, events, probes, request, answer } = page()
    const leaving = frame('leaving')
    const left = new AbortController()

    draws.request(leaving.draw, left.signal)

    const next = request('next')

    vi.advanceTimersByTime(svgDrawDeadline - 1)
    left.abort()

    expect(lastOf(probes).started()).toBe(true)
    expect(next.started()).toBe(false)

    await vi.advanceTimersByTimeAsync(svgDrawDeadline - 1)
    answer(lastOf(probes))

    expect(events).toEqual(['probe removed'])
    expect(next.started()).toBe(true)
  })

  it('blames the one whose frame left in flight when the built-in SVG misses the deadline after it', async () => {
    const { draws, events, probes, request, answer } = page()
    const leaving = frame('leaving')
    const left = new AbortController()

    draws.request(leaving.draw, left.signal)
    left.abort()

    const next = request('next')

    await vi.advanceTimersByTimeAsync(svgDrawDeadline)

    expect(events).toEqual(['probe removed', 'remove', 'mark leaving'])
    expect(probes).toHaveLength(2)
    expect(next.started()).toBe(false)

    answer(lastOf(probes))

    expect(events.slice(-2)).toEqual(['probe removed', 'frame again'])
  })
})

describe('the marks', () => {
  const saveRefusal = 'Saffron could not save the wallet state.'

  function inscriptionId(index: number): string {
    return `${'d'.repeat(64)}i${index}`
  }

  beforeEach(() => {
    vi.useRealTimers()
    fakeBrowser.reset()
    appState.value = walletState()
  })

  afterEach(() => {
    appState.value = null
    markFailure.value = null
    resetTo({ name: 'home' })
  })

  it('hold at once in the page that made them, before Saffron answers and when saving fails', async () => {
    const marked = inscriptionId(1)
    const { requests, held } = serve(() => 'hold')
    const marking = markStalled(marked)

    expect(stalledInscriptions.value.has(marked)).toBe(true)
    await vi.waitFor(() => expect(held).toHaveLength(1))
    expect(requests[0]).toMatchObject({
      operation: 'inscription.setStalled',
      payload: { inscriptionId: marked, stalled: true },
      shownWalletId: 'first',
    })

    held[0]?.respond({ ok: false, error: saveRefusal })
    await marking

    expect(stalledInscriptions.value.has(marked)).toBe(true)
    expect(markFailure.value).toBe(saveRefusal)
  })

  it("are also the active wallet's in the app state the page last read", () => {
    const marked = inscriptionId(2)

    appState.value = { ...walletState(), stalledInscriptions: [marked] }

    expect(stalledInscriptions.value.has(marked)).toBe(true)

    appState.value = walletState()

    expect(stalledInscriptions.value.has(marked)).toBe(false)
  })

  it('are saved by the service worker, and Draw again clears one', async () => {
    const marked = inscriptionId(3)
    let saved: string[] = []
    const { requests } = serve((request) => {
      if (request.operation === 'app.state') {
        return { ok: true, result: { ...walletState(), stalledInscriptions: saved } }
      }

      saved = (request.payload as { stalled: boolean }).stalled ? [marked] : []

      return { ok: true, result: null }
    })

    await markStalled(marked)

    expect(appState.value?.stalledInscriptions).toEqual([marked])

    await clearStall(marked)

    expect(requests.map(({ operation, payload }) => [operation, payload])).toEqual([
      ['inscription.setStalled', { inscriptionId: marked, stalled: true }],
      ['app.state', null],
      ['inscription.setStalled', { inscriptionId: marked, stalled: false }],
      ['app.state', null],
    ])
    expect(stalledInscriptions.value.has(marked)).toBe(false)
    expect(markFailure.value).toBeNull()
  })

  it('leave no notice when Saffron locked before saving one', async () => {
    const marked = inscriptionId(4)
    const unlocked = walletState()
    const locked: AppState = {
      ...unlocked,
      vault: { ...unlocked.vault, unlocked: false },
      wallets: [],
      activeWalletId: null,
      snapshot: null,
    }

    serve((request) =>
      request.operation === 'app.state'
        ? { ok: true, result: locked }
        : { ok: false, error: 'Saffron is locked', code: 'locked' },
    )
    await markStalled(marked)

    expect(appState.value?.vault.unlocked).toBe(false)
    expect(markFailure.value).toBeNull()
  })

  it('leave no notice when another window switched wallets before one was saved, and the page goes back to Home', async () => {
    const marked = inscriptionId(5)

    serve((request) =>
      request.operation === 'app.state'
        ? { ok: true, result: { ...walletState(), activeWalletId: 'second' } }
        : { ok: false, error: 'Another Saffron window switched wallets.', code: 'wallet-changed' },
    )
    navigate({ name: 'inscription', inscriptionId: marked })
    await markStalled(marked)

    expect(currentScreen.value).toEqual({ name: 'home' })
    expect(stalledInscriptions.value.has(marked)).toBe(true)
    expect(markFailure.value).toBeNull()
  })

  it('send the page back to Home when another window switched wallets just after one was saved', async () => {
    const marked = inscriptionId(6)

    serve((request) =>
      request.operation === 'app.state'
        ? { ok: true, result: { ...walletState(), activeWalletId: 'second' } }
        : { ok: true, result: null },
    )
    navigate({ name: 'inscription', inscriptionId: marked })
    await markStalled(marked)

    expect(appState.value?.activeWalletId).toBe('second')
    expect(currentScreen.value).toEqual({ name: 'home' })
    expect(markFailure.value).toBeNull()
  })
})
