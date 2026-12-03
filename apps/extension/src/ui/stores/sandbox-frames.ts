import { signal } from '@preact/signals'
import { type SandboxContent, sandboxDraw, sandboxPageUrl } from '../../sandbox/content'
import { markStalled, stalledInscriptions } from './stalled-inscriptions'
import { createSvgDraws, type SvgDraw, type SvgDraws } from './svg-draws'
import { palette, theme } from './theme'

type SvgShowing = 'drawable' | 'stalled' | 'stopped'

// Each sandbox frame keys itself by this, so a teardown frames them all again. While it is null the
// page shows no sandbox frame: a frame made while the old ones are still in the page lands in their
// stalled renderer, and none is made until a built-in SVG has drawn in a new one.
export const frameGeneration = signal<number | null>(0)

const svgDrawsStopped = signal(false)

const knownGoodSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'

let pageDraws: SvgDraws | null = null
let generations = 0

// Whether an SVG may be framed: not once it is marked, nor once the page has stopped drawing SVGs.
export function svgShowing(inscriptionId: string): SvgShowing {
  if (svgDrawsStopped.value) return 'stopped'

  return stalledInscriptions.value.has(inscriptionId) ? 'stalled' : 'drawable'
}

export function requestSvgDraw(draw: SvgDraw, signal: AbortSignal): void {
  pageDraws ??= watchedDraws()
  pageDraws.request(draw, signal)
}

function watchedDraws(): SvgDraws {
  const draws = createSvgDraws({
    removeFrames: async () => {
      frameGeneration.value = null
      await new Promise((rendered) => setTimeout(rendered))
    },
    mark: markStalled,
    frameAgain: () => {
      generations += 1
      frameGeneration.value = generations
    },
    probe,
    stop: () => {
      svgDrawsStopped.value = true
    },
  })

  window.addEventListener('message', (event) => draws.receive(event))

  return draws
}

// A fresh frame that draws a built-in SVG, to tell a renderer that draws from one still stalled.
function probe(): SvgDraw {
  const frame = document.createElement('iframe')
  const bytes = new TextEncoder().encode(knownGoodSvg).buffer
  const content: SandboxContent = { rendering: 'svg', bytes, variant: 'icon' }

  frame.src = sandboxPageUrl(theme.value, palette.value)
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('aria-hidden', 'true')
  frame.inert = true
  frame.className = 'pointer-events-none fixed top-0 left-0 size-4 border-0 opacity-0'
  frame.addEventListener('load', () => {
    frame.contentWindow?.postMessage(content, '*', [bytes])
    frame.contentWindow?.postMessage(sandboxDraw, '*')
  })

  return {
    inscriptionId: null,
    start: () => {
      document.body.append(frame)
      return frame.contentWindow
    },
    done: () => frame.remove(),
  }
}
