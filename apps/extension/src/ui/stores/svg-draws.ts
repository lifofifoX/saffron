import { sandboxFinished } from '../../sandbox/content'

// How long an SVG may take to draw, from the moment its page is told to; and how long the built-in
// SVG that checks the renderer may take, from the moment its frame is made.
export const svgDrawDeadline = 2000

// A stalled renderer can outlive its frames by seconds, and a frame made meanwhile can land in it.
// So the built-in SVG is tried in a fresh frame up to this many times before the page gives up.
export const rendererCheckLimit = 8

// Each stall costs seconds and fetches every tile again, so a page that has had this many draws no
// more SVGs.
export const svgStallLimit = 3

export type SvgDraw = {
  inscriptionId: string | null // null for the built-in SVG that checks the renderer
  priority?: boolean // full detail view queues ahead of offscreen/grid thumbnails (behind probes)
  start: () => Window | null // tells the page to draw; the frame's window, or null once it is gone
  done?: () => void
}

type SvgDrawHost = {
  removeFrames: () => Promise<void>
  mark: (inscriptionId: string) => void
  frameAgain: () => void
  probe: () => SvgDraw
  stop: () => void
}

type Message = { source: unknown; data: unknown }

export type SvgDraws = {
  request: (draw: SvgDraw, signal: AbortSignal) => void
  receive: (message: Message) => void
}

type InFlight = { draw: SvgDraw; source: Window; timer: ReturnType<typeof setTimeout> }

// A page's sandbox frames share one renderer, which an SVG that draws too long holds up for all of
// them. So SVGs draw one at a time, and one that misses the deadline is to blame: it is marked and
// not framed again, and every frame is removed. Then a built-in SVG draws in a fresh frame, again
// and again until one answers, which shows the renderer is new, and only then is the page framed
// again. If none answers, or the page has stalled too often, no SVG draws for the page's life. Only
// the fixed message from the frame in flight ends a draw, or that frame leaving the page.
export function createSvgDraws(host: SvgDrawHost): SvgDraws {
  const waiting: SvgDraw[] = []
  const detachAbort = new WeakMap<SvgDraw, () => void>()
  let inFlight: InFlight | null = null
  let departed: string | null = null // the SVG whose frame left mid-draw, while a built-in one draws
  let recovering = false
  let missedChecks = 0
  let stalls = 0
  let stopped = false

  function finish(draw: SvgDraw): void {
    detachAbort.get(draw)?.()
    detachAbort.delete(draw)
    draw.done?.()
  }

  function clearWaiting(): void {
    for (const draw of waiting.splice(0)) {
      detachAbort.get(draw)?.()
      detachAbort.delete(draw)
    }
  }

  function request(draw: SvgDraw, signal: AbortSignal): void {
    if (stopped || signal.aborted) return

    if (draw.priority) {
      const insertAt = waiting.findIndex((queued) => queued.inscriptionId !== null)
      if (insertAt === -1) waiting.push(draw)
      else waiting.splice(insertAt, 0, draw)
    } else {
      waiting.push(draw)
    }

    const onAbort = () => withdraw(draw)
    detachAbort.set(draw, () => signal.removeEventListener('abort', onAbort))
    signal.addEventListener('abort', onAbort, { once: true })
    advance()
  }

  // A frame gone before its turn leaves the queue. One gone mid-draw can never answer, so a built-in
  // SVG draws in its place: the renderer either draws it, or was stalled by the one that left. The
  // signal aborts before the frame is taken out of the page, and the built-in SVG's frame must be
  // made by then: made after, it would get a new renderer and draw whatever the old one was doing.
  function withdraw(draw: SvgDraw): void {
    detachAbort.delete(draw)

    if (inFlight?.draw !== draw) {
      const index = waiting.indexOf(draw)

      if (index !== -1) waiting.splice(index, 1)

      return
    }

    clearTimeout(inFlight.timer)
    inFlight = null
    departed = draw.inscriptionId
    waiting.unshift(host.probe())
    advance()
  }

  function advance(): void {
    if (inFlight || recovering) return

    const draw = waiting.shift()

    if (draw && !fly(draw)) advance()
  }

  function fly(draw: SvgDraw): boolean {
    const source = draw.start()

    if (!source) {
      finish(draw)
      return false
    }

    inFlight = { draw, source, timer: setTimeout(miss, svgDrawDeadline) }

    return true
  }

  // The source is compared first, so a message from any other window is never read.
  function receive(message: Message): void {
    if (!inFlight || message.source !== inFlight.source) return
    if (message.data !== sandboxFinished) return

    const { draw, timer } = inFlight

    clearTimeout(timer)
    inFlight = null
    departed = null
    finish(draw)

    if (!recovering) {
      advance()
      return
    }

    recovering = false

    if (stalls >= svgStallLimit) stop()

    host.frameAgain()
  }

  function miss(): void {
    const draw = inFlight?.draw

    if (!draw) return

    const blamed = draw.inscriptionId ?? departed

    inFlight = null
    departed = null
    finish(draw)

    if (blamed === null) missCheck()
    else recover(blamed)
  }

  async function recover(blamed: string): Promise<void> {
    recovering = true
    stalls += 1
    missedChecks = 0
    clearWaiting()
    await host.removeFrames()
    host.mark(blamed)
    check()
  }

  function check(): void {
    if (!fly(host.probe())) missCheck()
  }

  function missCheck(): void {
    missedChecks += 1

    if (missedChecks < rendererCheckLimit) {
      check()
      return
    }

    recovering = false
    stop()
    host.frameAgain()
  }

  function stop(): void {
    stopped = true
    clearWaiting()
    host.stop()
  }

  return { request, receive }
}
