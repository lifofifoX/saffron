import { shortInscriptionId } from '@saffron/ui'
import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { opaqueRedirect } from '../../../packages/chain/test/fake-fetcher'
import { sessionKeys } from '../src/shared/storage-keys'
import { CoinRowContent } from '../src/ui/components/coin-row'
import { InscriptionIcon, InscriptionMedia } from '../src/ui/components/inscription-media'
import { PopupApp } from '../src/ui/pages/popup/popup-app'
import { appState } from '../src/ui/stores/app'
import { goBack, navigate, resetTo, restoreStack } from '../src/ui/stores/navigation'
import { frameGeneration } from '../src/ui/stores/sandbox-frames'
import {
  clearStall,
  markFailure,
  markStalled,
  stalledInscriptions,
} from '../src/ui/stores/stalled-inscriptions'
import { svgDrawDeadline } from '../src/ui/stores/svg-draws'
import { palette, theme } from '../src/ui/stores/theme'
import {
  buttonNamed,
  feeOptions,
  fieldLabelled,
  mountBelowTheFold,
  remoteWalletState,
  screen,
  scrollNear,
  serve,
  settle,
  show,
  showBeforeAFrame,
  snapshotInscription,
  snapshotUtxo,
  walletSnapshot,
  walletState,
} from './popup-render'
import { streamedBody } from './streamed-body'

const page = snapshotInscription({ contentType: 'text/html;charset=utf-8' })
const picture = snapshotInscription({ contentType: 'image/png' })
const note = snapshotInscription({ contentType: 'text/plain;charset=utf-8' })
const vector = snapshotInscription({ contentType: 'image/svg+xml' })
const otherVector = snapshotInscription({ id: `${'c'.repeat(64)}i0`, contentType: 'image/svg+xml' })

afterEach(async () => {
  vi.useRealTimers()
  await show(null)
  vi.unstubAllGlobals()
})

function sandboxFrame(): HTMLIFrameElement {
  const frame = screen().querySelector('iframe')

  if (!frame) throw new Error('No sandbox frame')

  return frame
}

// linkedom loads no frames, so a test stands in for the sandbox page's window and its load.
async function loadSandbox(): Promise<ReturnType<typeof vi.fn>> {
  const postMessage = vi.fn()

  Object.defineProperty(sandboxFrame(), 'contentWindow', { value: { postMessage } })
  await act(() => {
    sandboxFrame().dispatchEvent(new window.Event('load'))
  })
  await settle()

  return postMessage
}

// The sandbox page's answer once it has drawn, so the next SVG's draw doesn't wait behind this one.
async function answerFromSandbox(): Promise<void> {
  const answer = Object.assign(new window.Event('message'), {
    source: sandboxFrame().contentWindow,
    data: 'finished',
  })

  await act(() => {
    window.dispatchEvent(answer)
  })
}

describe('inscription media', () => {
  it('is framed and fetched as it is put on the page in view, before a frame is drawn', async () => {
    const fetches = vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71])))

    vi.stubGlobal('fetch', fetches)
    vi.useFakeTimers()
    await showBeforeAFrame(h(InscriptionMedia, { inscription: picture, variant: 'thumbnail' }))

    expect(screen().querySelector('iframe')).not.toBeNull()
    expect(fetches).toHaveBeenCalledWith(picture.contentUrl, expect.anything())
  })

  it('renders in the sandbox page, which gets the bytes the popup fetched', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71])
    const fetches = vi.fn(async () => new Response(bytes))

    vi.stubGlobal('fetch', fetches)
    await show(h(InscriptionMedia, { inscription: picture, variant: 'thumbnail' }))

    expect(sandboxFrame().getAttribute('src')).toBe('/inscription.html?theme=dark&palette=mulberry')
    expect(sandboxFrame().getAttribute('sandbox')).toBe('allow-scripts')
    expect(sandboxFrame().hasAttribute('inert')).toBe(true)
    expect(fetches).toHaveBeenCalledWith(picture.contentUrl, expect.anything())

    const postMessage = await loadSandbox()

    expect(postMessage).toHaveBeenCalledTimes(1)

    const [content, targetOrigin, transfer] = postMessage.mock.calls[0] ?? []

    expect(content).toMatchObject({ rendering: 'raster', variant: 'thumbnail' })
    expect(content).not.toHaveProperty('contentType')
    expect(new Uint8Array(content.bytes)).toEqual(bytes)
    expect(targetOrigin).toBe('*')
    expect(transfer).toEqual([content.bytes])
    expect(sandboxFrame().className).toContain('opacity-0')

    await answerFromSandbox()

    expect(sandboxFrame().className).toContain('opacity-100')
  })

  it("frames ord's preview of other content types in the detail view, once ord answers for it", async () => {
    const fetches = vi.fn(async () => new Response(null))

    vi.stubGlobal('fetch', fetches)
    await show(h(InscriptionMedia, { inscription: page, variant: 'full' }))

    expect(sandboxFrame().hasAttribute('inert')).toBe(false)

    const postMessage = await loadSandbox()

    expect(fetches).toHaveBeenCalledTimes(1)
    expect(fetches).toHaveBeenCalledWith(
      page.previewUrl,
      expect.objectContaining({ method: 'HEAD' }),
    )
    expect(postMessage).toHaveBeenCalledWith(
      { rendering: 'preview', url: page.previewUrl },
      '*',
      [],
    )
    expect(screen().textContent).toContain('Untrusted code made by the inscriber')
  })

  it('shows a tile of anything that would run as a preview as its content type alone', async () => {
    const fetches = vi.fn()

    vi.stubGlobal('fetch', fetches)

    for (const contentType of ['text/html;charset=utf-8', 'video/mp4', 'audio/mpeg']) {
      await show(
        h(InscriptionMedia, { inscription: { ...page, contentType }, variant: 'thumbnail' }),
      )

      expect(screen().querySelector('iframe')).toBeNull()
      expect(screen().textContent).toBe(contentType)
    }

    expect(fetches).not.toHaveBeenCalled()
  })

  it('shows an error when ord refuses a preview, instead of framing its error page', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
    await show(h(InscriptionMedia, { inscription: page, variant: 'full' }))

    const postMessage = await loadSandbox()

    expect(postMessage).not.toHaveBeenCalled()
    expect(screen().querySelector('iframe')).toBeNull()
    expect(screen().textContent).toContain("Couldn't load the content from ord.")
  })

  it('shows an inscription whose details are not read yet by its ID, and frames nothing', async () => {
    const fetches = vi.fn()

    vi.stubGlobal('fetch', fetches)

    for (const variant of ['thumbnail', 'full'] as const) {
      await show(
        h(InscriptionMedia, { inscription: { ...page, number: null, contentType: null }, variant }),
      )

      expect(screen().querySelector('iframe')).toBeNull()
      expect(screen().textContent).toContain(shortInscriptionId(page.id))
    }

    expect(screen().textContent).toContain("Saffron hasn't read this inscription's details yet.")
    expect(fetches).not.toHaveBeenCalled()
  })

  it('says so when an inscription has no content type, and frames nothing', async () => {
    const fetches = vi.fn()

    vi.stubGlobal('fetch', fetches)

    for (const contentType of [null, '']) {
      await show(h(InscriptionMedia, { inscription: { ...page, contentType }, variant: 'full' }))

      expect(screen().querySelector('iframe')).toBeNull()
      expect(screen().textContent).toContain('This inscription has no content type.')
    }

    expect(fetches).not.toHaveBeenCalled()
  })

  it('shows only the content type of PDFs, fonts and 3D models', async () => {
    for (const contentType of ['application/pdf', 'font/woff2', 'model/gltf-binary']) {
      await show(h(InscriptionMedia, { inscription: { ...page, contentType }, variant: 'full' }))

      expect(screen().querySelector('iframe')).toBeNull()
      expect(screen().textContent).toContain(contentType)
      expect(screen().textContent).toContain("Saffron doesn't preview this kind of content.")

      await show(
        h(InscriptionMedia, { inscription: { ...page, contentType }, variant: 'thumbnail' }),
      )

      expect(screen().querySelector('iframe')).toBeNull()
      expect(screen().textContent).toBe(contentType)
    }
  })

  it('hands over only as much text as the view shows, and stops reading there', async () => {
    const { body, reads } = streamedBody(1024 * 1024 * 1024, 64 * 1024)

    vi.stubGlobal('fetch', async () => new Response(body))
    await show(h(InscriptionMedia, { inscription: note, variant: 'full' }))

    const postMessage = await loadSandbox()
    const [content] = postMessage.mock.calls[0] ?? []

    expect(content).toMatchObject({ rendering: 'text', variant: 'full' })
    expect(content.bytes.byteLength).toBe(16_000)
    expect(reads.cancelled).toBe(true)
  })

  // ord passes an inscription's own content-encoding through: 809 bytes of brotli unpack to 1 GiB.
  it('shows an error for an image past what any inscription holds, and stops reading', async () => {
    const { body, reads } = streamedBody(1024 * 1024 * 1024)

    vi.stubGlobal('fetch', async () => new Response(body))
    await show(h(InscriptionMedia, { inscription: picture, variant: 'thumbnail' }))

    const postMessage = await loadSandbox()

    expect(postMessage).not.toHaveBeenCalled()
    expect(reads.cancelled).toBe(true)
    expect(reads.bytes).toBeLessThanOrEqual(6 * 1024 * 1024)
    expect(screen().querySelector('iframe')).toBeNull()
    expect(screen().textContent).toBe('image/png')
  })

  it('shows only the content type when there is no preview to frame', async () => {
    await show(h(InscriptionMedia, { inscription: { ...page, previewUrl: null }, variant: 'full' }))

    expect(screen().querySelector('iframe')).toBeNull()
    expect(screen().textContent).toContain('text/html;charset=utf-8')
    expect(screen().textContent).toContain('only from the built-in ord server')
  })

  it('shows an error when ord refuses the content', async () => {
    vi.stubGlobal('fetch', async () => new Response('Not found', { status: 404 }))
    await show(h(InscriptionMedia, { inscription: picture, variant: 'full' }))

    const postMessage = await loadSandbox()

    expect(postMessage).not.toHaveBeenCalled()
    expect(screen().querySelector('iframe')).toBeNull()
    expect(screen().textContent).toContain('image/png')
    expect(screen().textContent).toContain("Couldn't load the content from ord.")
  })

  it('follows no redirect from ord, and says the content did not load', async () => {
    // Like Chrome's fetch, it follows the redirect to its other host unless told not to.
    const fetches = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.redirect === 'manual' ? opaqueRedirect() : new Response(new Uint8Array([1])),
    )

    vi.stubGlobal('fetch', fetches)
    await show(h(InscriptionMedia, { inscription: picture, variant: 'full' }))

    const postMessage = await loadSandbox()

    expect(fetches).toHaveBeenCalledTimes(1)
    expect(postMessage).not.toHaveBeenCalled()
    expect(screen().textContent).toContain("Couldn't load the content from ord.")
  })

  it('loads the content again when the user asks, once it failed', async () => {
    const fetches = vi.fn(async () => new Response('Not found', { status: 404 }))

    vi.stubGlobal('fetch', fetches)
    await show(h(InscriptionMedia, { inscription: picture, variant: 'full' }))
    await loadSandbox()
    fetches.mockImplementation(async () => new Response(new Uint8Array([1])))
    await act(() => {
      tryAgainButton().click()
    })

    const postMessage = await loadSandbox()

    expect(fetches).toHaveBeenCalledTimes(2)
    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({ rendering: 'raster', variant: 'full' })
    expect(screen().textContent).not.toContain("Couldn't load the content from ord.")
  })
})

function tryAgainButton(): HTMLButtonElement {
  const button = [...screen().querySelectorAll('button')].find(
    (candidate) => candidate.textContent === 'Try again',
  )

  if (!button) throw new Error('No Try again button')

  return button
}

// A preview's code can take the focus, and with it the keys typed for Recipient. A send is a page
// of its own, so the detail view and its preview are gone while one is in front.
describe('the detail view and a send from it', () => {
  const detailView = { name: 'inscription', inscriptionId: page.id } as const
  const sendPage = { name: 'send-inscription', inscriptionId: page.id } as const

  beforeEach(() => {
    fakeBrowser.reset()
    vi.stubGlobal('fetch', async () => new Response(null))
  })

  afterEach(() => {
    resetTo({ name: 'home' })
    appState.value = null
  })

  async function showPopup() {
    await fakeBrowser.storage.session.set({
      [sessionKeys.snapshot('first', 'regtest')]: walletSnapshot({ inscriptions: [page] }),
    })
    serve((request) => {
      if (request.operation === 'app.state') {
        return { ok: true, result: remoteWalletState() }
      }
      if (request.operation === 'fees.estimate') return { ok: true, result: feeOptions }

      return 'hold'
    })
    await show(h(PopupApp, { remembers: false }))
    await settle()
  }

  it('frames no preview while the send is in front, and frames it again on the way back', async () => {
    restoreStack([{ name: 'home' }, detailView])
    await showPopup()

    await vi.waitFor(() => expect(screen().querySelectorAll('iframe')).toHaveLength(1))

    await act(() => navigate(sendPage))
    await vi.waitFor(() => expect(fieldLabelled('Recipient')).toBeDefined())
    expect(screen().querySelector('iframe')).toBeNull()

    await act(() => goBack())
    await settle()

    expect(screen().querySelectorAll('iframe')).toHaveLength(1)
  })

  it('frames none in a popup that opens again on the send', async () => {
    restoreStack([{ name: 'home' }, detailView, sendPage])
    await showPopup()

    await vi.waitFor(() => expect(fieldLabelled('Recipient')).toBeDefined())
    expect(screen().querySelector('iframe')).toBeNull()
  })
})

describe("a coin row's inscription icon", () => {
  it('renders an image in the sandbox page', async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1])))
    await show(h(InscriptionIcon, { inscription: picture }))

    const postMessage = await loadSandbox()

    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({ rendering: 'raster', variant: 'icon' })
  })

  it('starts afresh, after a failed load, when the coin shows another inscription', async () => {
    const utxo = snapshotUtxo({ inscriptionCount: 2 })
    const row = (inscription: typeof picture) =>
      h(CoinRowContent, { utxo, inscriptions: [inscription], label: undefined })

    vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }))
    await show(row(picture))
    await loadSandbox()
    expect(screen().querySelector('iframe')).toBeNull()

    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1])))
    await show(row({ ...picture, id: `${'b'.repeat(64)}i0` }))

    const postMessage = await loadSandbox()

    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({ rendering: 'raster', variant: 'icon' })
  })

  it('names any other kind of content without a frame', async () => {
    await show(h(InscriptionIcon, { inscription: page }))

    expect(screen().querySelector('iframe')).toBeNull()
    expect(screen().textContent).toBe('HTML')
  })
})

describe('an inscription below what the page shows', () => {
  afterEach(() => {
    mountBelowTheFold(false)
  })

  it('is framed, and its content fetched, only once its tile comes near', async () => {
    const fetches = vi.fn(async () => new Response(new Uint8Array([1])))

    vi.stubGlobal('fetch', fetches)
    mountBelowTheFold()
    await show(h(InscriptionMedia, { inscription: picture, variant: 'thumbnail' }))

    expect(screen().querySelector('iframe')).toBeNull()
    expect(fetches).not.toHaveBeenCalled()

    await scrollNear(screen())

    const postMessage = await loadSandbox()

    expect(fetches).toHaveBeenCalledTimes(1)
    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({ rendering: 'raster' })
  })

  it("leaves its coin row's square empty until the row comes near", async () => {
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1])))
    mountBelowTheFold()
    await show(h(InscriptionIcon, { inscription: picture }))

    expect(screen().querySelector('iframe')).toBeNull()

    await scrollNear(screen())

    expect(screen().querySelector('iframe')).not.toBeNull()
  })

  it('stays unframed when the page frames its inscriptions again, and framed once it was', async () => {
    const generation = frameGeneration.value
    const framed = () => screen().querySelectorAll('iframe').length
    const frameAgain = async () => {
      await act(() => {
        frameGeneration.value = null
      })
      await act(() => {
        frameGeneration.value = (generation ?? 0) + 1
      })
    }

    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1])))
    mountBelowTheFold()

    try {
      await show(h(InscriptionMedia, { inscription: picture, variant: 'thumbnail' }))
      await frameAgain()

      expect(framed()).toBe(0)

      await scrollNear(screen())
      await frameAgain()

      expect(framed()).toBe(1)
    } finally {
      frameGeneration.value = generation
    }
  })
})

describe('an SVG', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    appState.value = walletState()
  })

  afterEach(() => {
    appState.value = null
    markFailure.value = null
  })

  it('is drawn once by the sandbox page, in every view', async () => {
    vi.stubGlobal('fetch', async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>'))

    for (const view of [
      h(InscriptionMedia, { inscription: vector, variant: 'thumbnail' }),
      h(InscriptionMedia, { inscription: vector, variant: 'full' }),
      h(InscriptionIcon, { inscription: vector }),
    ]) {
      await show(view)

      const postMessage = await loadSandbox()

      expect(postMessage.mock.calls[0]?.[0]).toMatchObject({ rendering: 'svg' })
      expect(postMessage.mock.calls[1]).toEqual(['draw', '*', []])

      await answerFromSandbox()
      await show(null)
    }
  })

  it('hands over its content at once and is told to draw only in its turn, so no content waits in the popup', async () => {
    vi.stubGlobal('fetch', async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>'))

    await show(
      h('div', null, [
        h(InscriptionMedia, { inscription: vector, variant: 'thumbnail' }),
        h(InscriptionMedia, { inscription: otherVector, variant: 'thumbnail' }),
      ]),
    )

    const frames = [...screen().querySelectorAll('iframe')]
    const posted = frames.map(() => vi.fn())

    for (const [index, frame] of frames.entries()) {
      Object.defineProperty(frame, 'contentWindow', { value: { postMessage: posted[index] } })
    }

    await act(() => {
      for (const frame of frames) frame.dispatchEvent(new window.Event('load'))
    })
    await settle()

    expect(posted[0]?.mock.calls.map(([message]) => message)).toEqual([
      expect.objectContaining({ rendering: 'svg' }),
      'draw',
    ])
    expect(posted[1]?.mock.calls.map(([message]) => message)).toEqual([
      expect.objectContaining({ rendering: 'svg' }),
    ])

    await answerFromSandbox()

    expect(posted[1]?.mock.calls.at(-1)?.[0]).toBe('draw')

    await act(() => {
      window.dispatchEvent(
        Object.assign(new window.Event('message'), {
          source: frames[1]?.contentWindow,
          data: 'finished',
        }),
      )
    })
  })

  it('is not framed once marked: a tile shows its type, the detail view says why and draws it again on request', async () => {
    const fetches = vi.fn(async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>'))
    const { requests } = serve((request) =>
      request.operation === 'app.state'
        ? { ok: true, result: walletState() }
        : { ok: true, result: null },
    )

    vi.stubGlobal('fetch', fetches)
    appState.value = { ...walletState(), stalledInscriptions: [vector.id] }

    await show(h(InscriptionMedia, { inscription: vector, variant: 'thumbnail' }))

    expect(screen().querySelector('iframe')).toBeNull()
    expect(screen().textContent).toBe('image/svg+xml')

    await show(h(InscriptionIcon, { inscription: vector }))

    expect(screen().querySelector('iframe')).toBeNull()

    await show(h(InscriptionMedia, { inscription: vector, variant: 'full' }))

    expect(screen().querySelector('iframe')).toBeNull()
    expect(screen().textContent).toContain(
      'Saffron stopped drawing this SVG because it took too long.',
    )
    expect(fetches).not.toHaveBeenCalled()

    const drawAgain = buttonNamed('Draw again') as HTMLButtonElement

    await act(() => {
      drawAgain.click()
    })
    await settle()

    const postMessage = await loadSandbox()

    expect(requests[0]).toMatchObject({
      operation: 'inscription.setStalled',
      payload: { inscriptionId: vector.id, stalled: false },
    })
    expect(stalledInscriptions.value.has(vector.id)).toBe(false)
    expect(postMessage.mock.calls[0]?.[0]).toMatchObject({ rendering: 'svg', variant: 'full' })

    await answerFromSandbox()
  })

  it('stays marked in the page that marked it when saving the mark fails, and the popup says why until the screen changes', async () => {
    const saveRefusal = 'Saffron could not save the wallet state.'
    const alerts = () =>
      [...screen().querySelectorAll('[role="alert"]')].map((alert) => alert.textContent)

    await fakeBrowser.storage.session.set({
      [sessionKeys.snapshot('first', 'regtest')]: walletSnapshot({ inscriptions: [vector] }),
    })
    serve((request) => {
      if (request.operation === 'app.state') {
        return { ok: true, result: remoteWalletState() }
      }
      if (request.operation === 'inscription.setStalled') return { ok: false, error: saveRefusal }

      return 'hold'
    })
    appState.value = null
    resetTo({ name: 'home' })
    await show(h(PopupApp, { remembers: false }))
    await settle()

    try {
      await act(() => markStalled(vector.id))

      expect(alerts()).toContain(saveRefusal)

      await act(() => navigate({ name: 'inscription', inscriptionId: vector.id }))
      await vi.waitFor(() =>
        expect(screen().textContent).toContain(
          'Saffron stopped drawing this SVG because it took too long.',
        ),
      )

      expect(alerts()).not.toContain(saveRefusal)
      expect(screen().querySelector('iframe')).toBeNull()
    } finally {
      await clearStall(vector.id)
      resetTo({ name: 'home' })
    }
  })

  it('that misses its deadline is marked at once; the frames beside it are removed, and framed anew only once a built-in SVG has drawn', async () => {
    const fetches = vi.fn(async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>'))
    const { held } = serve(() => 'hold')
    const frames = () => [...screen().querySelectorAll('iframe')]
    const builtIn = () =>
      [...document.querySelectorAll('iframe')].find((frame) => !screen().contains(frame))
    const pass = (milliseconds: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(milliseconds)
      })
    const load = async () => {
      for (const frame of frames()) {
        Object.defineProperty(frame, 'contentWindow', {
          value: { postMessage: vi.fn() },
          configurable: true,
        })
      }

      await act(async () => {
        for (const frame of frames()) frame.dispatchEvent(new window.Event('load'))

        await vi.advanceTimersByTimeAsync(0)
      })
    }
    const framePrototype = Object.getPrototypeOf(document.createElement('iframe'))
    const windows = new WeakMap<object, object>()

    // linkedom gives a frame no window, so each gets a stand-in of its own.
    Object.defineProperty(framePrototype, 'contentWindow', {
      configurable: true,
      get() {
        if (!windows.has(this)) windows.set(this, { postMessage: vi.fn() })

        return windows.get(this)
      },
    })
    vi.stubGlobal('fetch', fetches)
    vi.useFakeTimers()

    try {
      await show(
        h('div', null, [
          h(InscriptionMedia, { inscription: vector, variant: 'thumbnail' }),
          h(InscriptionMedia, { inscription: picture, variant: 'thumbnail' }),
        ]),
      )
      await load()

      const framed = frames()

      expect(framed).toHaveLength(2)
      expect(fetches).toHaveBeenCalledTimes(2)

      await pass(svgDrawDeadline + 10)

      expect(stalledInscriptions.value.has(vector.id)).toBe(true)
      expect(held.map(({ request }) => request.payload)).toEqual([
        { inscriptionId: vector.id, stalled: true },
      ])
      expect(frames()).toHaveLength(0)
      expect(builtIn()).toBeDefined()

      await act(() => {
        window.dispatchEvent(
          Object.assign(new window.Event('message'), {
            source: builtIn()?.contentWindow,
            data: 'finished',
          }),
        )
      })

      expect(builtIn()).toBeUndefined()
      expect(frames()).toHaveLength(1)
      expect(framed).not.toContain(frames()[0])
      expect(screen().textContent).toBe('image/svg+xml')

      await load()

      expect(fetches).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
      delete framePrototype.contentWindow
      clearStall(vector.id)
    }
  })

  it('is framed anew when the theme changes, so its page never loads again in a frame that is drawing', async () => {
    vi.stubGlobal('fetch', async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>'))

    await show(h(InscriptionMedia, { inscription: vector, variant: 'thumbnail' }))
    await loadSandbox()

    const framed = sandboxFrame()

    try {
      await act(() => {
        theme.value = 'light'
      })

      expect(sandboxFrame()).not.toBe(framed)
      expect(sandboxFrame().getAttribute('src')).toContain('theme=light')
    } finally {
      theme.value = 'dark'
    }
  })

  it('is framed anew when the palette changes, and its page draws in that palette', async () => {
    vi.stubGlobal('fetch', async () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>'))

    await show(h(InscriptionMedia, { inscription: vector, variant: 'thumbnail' }))
    await loadSandbox()

    const framed = sandboxFrame()

    try {
      await act(() => {
        palette.value = 'graphite'
      })

      expect(sandboxFrame()).not.toBe(framed)
      expect(sandboxFrame().getAttribute('src')).toContain('palette=graphite')
    } finally {
      palette.value = 'mulberry'
    }
  })

  it('reads no message from a window it framed nothing in, while a frame is drawing', async () => {
    let read = false

    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([137, 80, 78, 71])))
    await show(h(InscriptionMedia, { inscription: picture, variant: 'thumbnail' }))
    await loadSandbox()

    const message = Object.defineProperty(
      Object.assign(new window.Event('message'), { source: { postMessage: vi.fn() } }),
      'data',
      {
        get() {
          read = true

          return 'finished'
        },
      },
    )

    await act(() => {
      window.dispatchEvent(message)
    })

    expect(read).toBe(false)
    expect(sandboxFrame().className).toContain('opacity-0')

    await answerFromSandbox()

    expect(sandboxFrame().className).not.toContain('opacity-0')
  })

  it('shares one window message listener across tiles and removes it once they finish', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71])
    const originalAdd = window.addEventListener.bind(window)
    const originalRemove = window.removeEventListener.bind(window)
    let addedMessages = 0
    let removedMessages = 0
    const second = snapshotInscription({ id: `${'d'.repeat(64)}i0`, contentType: 'image/png' })

    window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'message') addedMessages += 1

      originalAdd(type, listener)
    }) as typeof window.addEventListener
    window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'message') removedMessages += 1

      originalRemove(type, listener)
    }) as typeof window.removeEventListener
    vi.stubGlobal('fetch', async () => new Response(bytes))

    try {
      await show(
        h('div', {}, [
          h(InscriptionMedia, { inscription: picture, variant: 'thumbnail' }),
          h(InscriptionMedia, { inscription: second, variant: 'thumbnail' }),
        ]),
      )

      const frames = [...screen().querySelectorAll('iframe')]

      for (const frame of frames) {
        Object.defineProperty(frame, 'contentWindow', { value: { postMessage: vi.fn() } })
        await act(() => {
          frame.dispatchEvent(new window.Event('load'))
        })
      }
      await settle()

      expect(addedMessages).toBe(1)

      for (const frame of frames) {
        await act(() => {
          window.dispatchEvent(
            Object.assign(new window.Event('message'), {
              source: frame.contentWindow,
              data: 'finished',
            }),
          )
        })
      }

      expect(removedMessages).toBe(1)
    } finally {
      window.addEventListener = originalAdd
      window.removeEventListener = originalRemove
    }
  })
})
