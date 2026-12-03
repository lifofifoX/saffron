import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { requestsFor, serve } from './popup-render'

const start = Date.UTC(2026, 10, 3, 12)

// Each test starts with a page that has reported nothing yet.
async function page() {
  vi.resetModules()

  return {
    ...(await import('../src/ui/session/user-activity')),
    ...serve(() => ({ ok: true, result: null })),
  }
}

describe('page activity', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(start)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('puts off auto-lock once per interval for clicks and keys, and at once when touched', async () => {
    const { reportActivity, touchSession, requests } = await page()

    reportActivity()
    reportActivity()
    await vi.advanceTimersByTimeAsync(0)
    expect(requestsFor(requests, 'session.touch')).toBe(1)

    await vi.advanceTimersByTimeAsync(20_000)
    touchSession()
    await vi.advanceTimersByTimeAsync(0)
    expect(requestsFor(requests, 'session.touch')).toBe(2)

    await vi.advanceTimersByTimeAsync(20_000)
    reportActivity()
    await vi.advanceTimersByTimeAsync(0)
    expect(requestsFor(requests, 'session.touch')).toBe(2)
  })

  // Activity dropped inside an interval would leave the deadline counting from the interval's
  // start, so Saffron could lock under hands that were at it less than the timeout ago.
  it('reports activity inside an interval when the interval ends, once', async () => {
    const { reportActivity, requests } = await page()

    reportActivity()
    await vi.advanceTimersByTimeAsync(10_000)
    reportActivity()
    reportActivity()
    await vi.advanceTimersByTimeAsync(19_000)
    expect(requestsFor(requests, 'session.touch')).toBe(1)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(requestsFor(requests, 'session.touch')).toBe(2)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(requestsFor(requests, 'session.touch')).toBe(2)
  })

  it('reports nothing later once a touch has put auto-lock off', async () => {
    const { reportActivity, touchSession, requests } = await page()

    reportActivity()
    await vi.advanceTimersByTimeAsync(10_000)
    reportActivity()
    touchSession()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(requestsFor(requests, 'session.touch')).toBe(2)
  })
})
