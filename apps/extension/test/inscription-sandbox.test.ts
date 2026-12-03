import { parseHTML } from 'linkedom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { findSandboxBoundaryViolations } from '../scripts/sandbox-boundary'
import { previewPolicy } from '../src/config/content-security-policy'
import { contentRendering, readContent, type SandboxContent } from '../src/sandbox/content'
import { fitPlacement } from '../src/sandbox/draw-svg'
import { renderInscription, watchContent } from '../src/sandbox/render-inscription'
import { contentKind } from '../src/ui/format/inscriptions'
import { streamedBody } from './streamed-body'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function sandboxRoot(): HTMLElement {
  const { document } = parseHTML(
    '<!doctype html><html><body><div id="content"></div></body></html>',
  )
  const root = document.getElementById('content')

  if (!root) throw new Error('No root')

  return root
}

function bytesOf(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer
}

// The sandbox page watching for content, and a way to hand it a message as some window would.
function framedPage(root: HTMLElement) {
  const parent = { postMessage: vi.fn() }
  const listeners: ((event: { source: unknown; data: unknown }) => Promise<void>)[] = []
  const page = {
    parent,
    addEventListener: (_type: string, listener: (typeof listeners)[number]) => {
      listeners.push(listener)
    },
  } as unknown as Window

  watchContent(page, root)

  return {
    parent,
    hand: async (source: unknown, data: SandboxContent | 'draw') =>
      listeners[0]?.({ source, data }),
  }
}

describe('which content the sandbox page renders itself', () => {
  it('renders images, SVGs and text from bytes', () => {
    expect(contentRendering('image/png')).toBe('raster')
    expect(contentRendering('image/gif')).toBe('raster')
    expect(contentRendering('image/svg+xml')).toBe('svg')
    expect(contentRendering('text/plain;charset=utf-8')).toBe('text')
    expect(contentRendering('text/markdown')).toBe('text')
    expect(contentRendering('application/json')).toBe('text')
    expect(contentRendering('APPLICATION/JSON; charset=utf-8')).toBe('text')
    expect(contentRendering('application/json-patch+json')).toBe('text')
    expect(contentRendering('application/json-seq')).toBe('text')
    expect(contentRendering('text/javascript1.5')).toBe('text')
    expect(contentKind('APPLICATION/JSON; charset=utf-8')).toBe('JSON')
    expect(contentKind('application/json-patch+json')).toBe('JSON')
    expect(contentKind('application/json-seq')).toBe('JSON')
    expect(contentKind('text/javascript1.5')).toBe('JS')
    expect(contentKind('Application/PDF; charset=utf-8')).toBe('PDF')
    expect(contentKind('Application/PdfNote')).toBe('FILE')
    expect(contentKind('Application/JSONish')).toBe('FILE')
  })

  // Chrome reads all of these as SVG.
  it('draws an SVG once however its label is written', () => {
    for (const contentType of [
      'image/svg+xml;charset=utf-8',
      'IMAGE/SVG+XML',
      'Image/Svg+Xml; charset=UTF-8',
      'image/svg+xml ;charset=utf-8',
      ' image/svg+xml',
    ]) {
      expect(contentRendering(contentType)).toBe('svg')
    }
  })

  // Chrome reads this one as SVG too, but the page hands raster bytes to Chrome under a type of its
  // own, so it shows nothing.
  it('hands over a label it does not read as SVG as a raster image', () => {
    expect(contentRendering('image/svg+xml,')).toBe('raster')
    expect(contentRendering('IMAGE/SVG+XML,')).toBe('raster')
  })

  it('tells an image by its type in any case', () => {
    expect(contentRendering('IMAGE/PNG')).toBe('raster')
    expect(contentRendering(' Image/Gif ;q=1')).toBe('raster')
  })

  // ord 0.29.1 serves these previews under script-src-elem with outside hosts and no default-src,
  // which Chrome refuses under previewPolicy.
  it('renders code as text, since ord previews it with scripts from other hosts', () => {
    for (const contentType of [
      'text/javascript',
      'application/x-javascript',
      'text/css',
      'application/yaml',
      'text/x-python',
    ]) {
      expect(contentRendering(contentType)).toBe('text')
    }
  })

  it('shows only the content type of PDFs, fonts and 3D models', () => {
    for (const contentType of [
      'application/pdf',
      'Application/PDF; charset=utf-8',
      'font/woff2',
      'FONT/WOFF2',
      'font/ttf',
      'model/gltf-binary',
      'model/gltf+json',
    ]) {
      expect(contentRendering(contentType)).toBe('none')
    }
  })

  it('tells text types in any case, without matching a longer subtype', () => {
    expect(contentRendering(' Text/Plain ; charset=utf-8')).toBe('text')
    expect(contentRendering('APPLICATION/JSON')).toBe('text')
    expect(contentRendering('text/plainish')).toBe('preview')
  })

  it('frames ord for HTML, video, audio and types Saffron does not know', () => {
    expect(contentRendering('text/html;charset=utf-8')).toBe('preview')
    expect(contentRendering('video/mp4')).toBe('preview')
    expect(contentRendering('audio/mpeg')).toBe('preview')
    expect(contentRendering('application/x-unknown')).toBe('preview')
  })

  it('frames nothing for an inscription with no type, or whose type is not read yet', () => {
    expect(contentRendering(null)).toBe('none')
    expect(contentRendering('')).toBe('none')
  })
})

describe('reading the content', () => {
  it('reads a body that ends within the limit whole', async () => {
    const { body } = streamedBody(3000)

    expect((await readContent(body, 'raster', 'full')).byteLength).toBe(3000)
  })

  it('reads text only as far as the view shows it, then cancels the rest', async () => {
    const tile = streamedBody(1024 * 1024, 64)
    const detail = streamedBody(1024 * 1024 * 1024, 64 * 1024)

    expect((await readContent(tile.body, 'text', 'thumbnail')).byteLength).toBe(480)
    expect(tile.reads).toMatchObject({ cancelled: true })
    expect(tile.reads.bytes).toBeLessThan(1024)

    expect((await readContent(detail.body, 'text', 'full')).byteLength).toBe(16_000)
    expect(detail.reads).toMatchObject({ cancelled: true })
    expect(detail.reads.bytes).toBeLessThanOrEqual(128 * 1024)
  })

  it('fails an image past 4 MiB, whatever it unpacks to, after reading only that much', async () => {
    for (const rendering of ['raster', 'svg'] as const) {
      const exact = streamedBody(4 * 1024 * 1024)
      const bomb = streamedBody(1024 * 1024 * 1024)

      expect((await readContent(exact.body, rendering, 'icon')).byteLength).toBe(4 * 1024 * 1024)
      await expect(readContent(bomb.body, rendering, 'icon')).rejects.toThrow('too large')
      expect(bomb.reads).toMatchObject({ cancelled: true })
      expect(bomb.reads.bytes).toBeLessThanOrEqual(6 * 1024 * 1024)
    }
  })
})

describe('the sandbox page', () => {
  it('shows a raster image from a blob of a type Chrome never reads as SVG', () => {
    const root = sandboxRoot()
    const blobAddress = vi.spyOn(URL, 'createObjectURL')

    renderInscription(root, {
      rendering: 'raster',
      bytes: bytesOf('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      variant: 'full',
    })

    const image = root.querySelector('img')

    expect(image?.getAttribute('src')).toMatch(/^blob:/)
    expect(image?.className).toContain('object-contain')
    expect(blobAddress.mock.calls[0]?.[0]).toMatchObject({ type: 'application/octet-stream' })
    expect(root.querySelector('script')).toBeNull()
  })

  it('shows text as text, cut to what the tile holds', () => {
    const root = sandboxRoot()
    const text = `<b>bold</b>${'x'.repeat(5000)}`

    renderInscription(root, { rendering: 'text', bytes: bytesOf(text), variant: 'thumbnail' })

    expect(root.querySelector('b')).toBeNull()
    expect(root.textContent).toBe(text.slice(0, 120))

    renderInscription(root, { rendering: 'text', bytes: bytesOf(text), variant: 'full' })

    expect(root.textContent).toBe(text.slice(0, 4000))
  })

  it("frames ord's preview sandboxed, and only if ord's policy keeps it on ord", () => {
    const root = sandboxRoot()

    renderInscription(root, {
      rendering: 'preview',
      url: 'http://127.0.0.1:8080/preview/abci0',
    })

    const frame = root.querySelector('iframe')

    expect(frame?.getAttribute('src')).toBe('http://127.0.0.1:8080/preview/abci0')
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame?.getAttribute('csp')).toBe(previewPolicy)
    expect(frame?.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('takes content only from the page that framed it, and answers it with one fixed message', async () => {
    const root = sandboxRoot()
    const { parent, hand } = framedPage(root)
    const data: SandboxContent = { rendering: 'text', bytes: bytesOf('hello'), variant: 'full' }

    await hand({}, data)

    expect(root.textContent).toBe('')
    expect(parent.postMessage).not.toHaveBeenCalled()

    await hand(parent, data)

    expect(root.textContent).toBe('hello')
    expect(parent.postMessage.mock.calls).toEqual([['finished', '*']])
  })

  it('keeps an SVG until the popup says to draw, and answers only once it has finished with it, one that fails to load too', async () => {
    const root = sandboxRoot()
    const { parent, hand } = framedPage(root)
    const failures: (() => void)[] = []

    // An image that loads nothing until the test fails it, as Chrome fails an SVG it can't parse.
    class UnloadedImage extends EventTarget {
      set src(address: string) {
        if (address) failures.push(() => this.dispatchEvent(new Event('error')))
      }
    }

    vi.stubGlobal('Image', UnloadedImage)
    root.textContent = 'before'

    await hand(parent, { rendering: 'svg', bytes: bytesOf('<svg'), variant: 'thumbnail' })

    expect(failures).toHaveLength(0)
    expect(parent.postMessage).not.toHaveBeenCalled()

    const drawn = hand(parent, 'draw')

    await Promise.resolve()

    expect(failures).toHaveLength(1)
    expect(parent.postMessage).not.toHaveBeenCalled()

    failures[0]?.()
    await drawn

    expect(root.childNodes).toHaveLength(0)
    expect(parent.postMessage.mock.calls).toEqual([['finished', '*']])

    await hand(parent, 'draw')

    expect(failures).toHaveLength(1)
    expect(parent.postMessage).toHaveBeenCalledTimes(1)
  })
})

describe('where an SVG is drawn in its box', () => {
  it('fits it whole, centred, in a tile and the detail view', () => {
    expect(fitPlacement(300, 150, 320, 320, 'contain')).toEqual({
      x: 0,
      y: 80,
      width: 320,
      height: 160,
    })
    expect(fitPlacement(75, 150, 320, 320, 'contain')).toEqual({
      x: 80,
      y: 0,
      width: 160,
      height: 320,
    })
  })

  it("covers a coin row's square with it, centred", () => {
    expect(fitPlacement(300, 150, 64, 64, 'cover')).toEqual({
      x: -32,
      y: 0,
      width: 128,
      height: 64,
    })
  })

  it('fills the box with one Chrome gives no natural size', () => {
    for (const [naturalWidth, naturalHeight] of [
      [0, 150],
      [150, 0],
      [0, 0],
    ] as const) {
      expect(fitPlacement(naturalWidth, naturalHeight, 320, 320, 'contain')).toEqual({
        x: 0,
        y: 0,
        width: 320,
        height: 320,
      })
    }
  })
})

describe('sandbox bundle boundary', () => {
  it('flags restricted packages and ui paths while ignoring checkout parent names and allowing stylesheets and dev reload', () => {
    const clean = findSandboxBoundaryViolations(
      {
        'chunks/inscription.js': {
          type: 'chunk',
          fileName: 'chunks/inscription.js',
          facadeModuleId:
            '/work/ui/saffron/apps/extension/src/entrypoints/inscription.sandbox/main.ts',
          imports: [],
          dynamicImports: [],
          modules: {
            '/work/ui/saffron/apps/extension/src/sandbox/render-inscription.ts': {},
            '/work/ui/saffron/apps/extension/src/config/content-security-policy.ts': {},
            '/work/ui/saffron/packages/ui/src/tokens/page-base.css': {},
          },
        },
      },
      undefined,
      { repoRoot: '/work/ui/saffron' },
    )
    expect(clean).toEqual([])

    const serveBundle = {
      'chunks/inscription.js': {
        type: 'chunk' as const,
        fileName: 'chunks/inscription.js',
        facadeModuleId:
          '/work/ui/saffron/apps/extension/src/entrypoints/inscription.sandbox/main.ts',
        imports: [],
        dynamicImports: [],
        modules: {
          '/work/ui/saffron/node_modules/.pnpm/wxt@0.20.20/node_modules/wxt/dist/virtual/reload-html.mjs':
            {},
          '/work/ui/saffron/apps/extension/src/sandbox/render-inscription.ts': {},
        },
      },
    }
    expect(
      findSandboxBoundaryViolations(serveBundle, undefined, {
        command: 'serve',
        repoRoot: '/work/ui/saffron',
      }),
    ).toEqual([])
    expect(
      findSandboxBoundaryViolations(serveBundle, undefined, {
        command: 'build',
        repoRoot: '/work/ui/saffron',
      }),
    ).toHaveLength(1)

    const leaky = findSandboxBoundaryViolations(
      {
        'inscription.html': {
          type: 'asset',
          fileName: 'inscription.html',
          source: '<script type="module" src="/chunks/inscription.js"></script>',
        },
        'chunks/inscription.js': {
          type: 'chunk',
          fileName: 'chunks/inscription.js',
          facadeModuleId:
            '/work/ui/saffron/apps/extension/src/entrypoints/inscription.sandbox/main.ts',
          imports: ['chunks/shared.js'],
          dynamicImports: [],
          modules: {
            '/work/ui/saffron/apps/extension/src/sandbox/helper.tsx': {},
          },
        },
        'chunks/shared.js': {
          type: 'chunk',
          fileName: 'chunks/shared.js',
          imports: [],
          dynamicImports: [],
          modules: {
            '/work/ui/saffron/node_modules/.pnpm/preact@10.29.0/node_modules/preact/jsx-runtime/dist/jsxRuntime.module.js':
              {},
            '/work/ui/saffron/node_modules/.pnpm/wxt@0.20.20/node_modules/wxt/dist/browser.mjs': {},
            '/work/ui/saffron/packages/ui/src/format/fee-rate.ts': {},
          },
        },
      },
      undefined,
      { repoRoot: '/work/ui/saffron' },
    )
    expect(leaky).toHaveLength(3)
    expect(leaky.join('\n')).toMatch(/preact/)
    expect(leaky.join('\n')).toMatch(/wxt/)
    expect(leaky.join('\n')).toMatch(/packages\/ui\/src\/format\/fee-rate\.ts/)
  })
})
