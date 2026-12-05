import { fetchWithoutRedirects } from '@saffron/chain'
import { Button, shortInscriptionId } from '@saffron/ui'
import type { ComponentChild } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import {
  contentRendering,
  type InscriptionVariant,
  readContent,
  type SandboxContent,
  sandboxDraw,
  sandboxFinished,
  sandboxPageUrl,
} from '../../sandbox/content'
import type { SnapshotInscription } from '../../shared/wallet-types'
import { contentKind, inscriptionLabel } from '../format/inscriptions'
import { useNearView } from '../hooks/near-view'
import { useScreenPlace } from '../hooks/screen-place'
import { frameGeneration, requestSvgDraw, svgShowing } from '../stores/sandbox-frames'
import { clearStall } from '../stores/stalled-inscriptions'
import { palette, theme } from '../stores/theme'

export type ThumbnailInscription = Pick<
  SnapshotInscription,
  'id' | 'number' | 'contentType' | 'contentUrl'
>

type InscriptionMediaProps = {
  inscription: SnapshotInscription
  variant: Exclude<InscriptionVariant, 'icon'>
}

type InscriptionFrameProps = {
  inscription: ThumbnailInscription
  url: string
  rendering: SandboxContent['rendering']
  variant: InscriptionVariant
  onFailure: () => void
}

type SandboxFrameProps = InscriptionFrameProps & {
  theme: string
  palette: string
  onDrawn: (drawn: boolean) => void // true once the page has finished, false as the frame goes
}

const frameClass = 'aspect-square w-full overflow-hidden rounded-group bg-surface-raised'

// Mounted only when a tile has failed so healthy offscreen tiles don't subscribe to
// ScreenPlaceContext and re-render on every screen push or pop.
function RetryOnFront({ onRetry }: { onRetry: () => void }) {
  const inFront = useScreenPlace() === 'front'
  const wasBehind = useRef(!inFront)

  useEffect(() => {
    if (inFront && wasBehind.current) onRetry()
    wasBehind.current = !inFront
  }, [inFront])

  return null
}

export function InscriptionMedia({ inscription, variant }: InscriptionMediaProps) {
  const [failed, setFailed] = useState(false)
  const retry = failed && <RetryOnFront onRetry={() => setFailed(false)} />
  const rendering = contentRendering(inscription.contentType)
  const contentType = inscription.contentType ?? ''
  const showing = rendering === 'svg' ? svgShowing(inscription.id) : 'drawable'

  const placeholder = () => (
    <div class={`${frameClass} flex items-center justify-center p-2`}>
      {retry}
      <span class="truncate font-mono text-[10px] text-content-muted">
        {contentType || shortInscriptionId(inscription.id)}
      </span>
    </div>
  )

  // A tile never runs the inscription's own code: only the detail view frames ord's preview.
  if (
    variant === 'thumbnail' &&
    (failed ||
      rendering === 'preview' ||
      rendering === 'none' ||
      showing === 'stalled' ||
      showing === 'stopped')
  ) {
    return placeholder()
  }

  if (failed) {
    return actioned(
      noted(placeholder(), "Couldn't load the content from ord.", 'text-danger'),
      'Try again',
      () => setFailed(false),
    )
  }

  if (showing === 'stalled') {
    return actioned(
      noted(placeholder(), 'Saffron stopped drawing this SVG because it took too long.'),
      'Draw again',
      () => clearStall(inscription.id),
    )
  }

  if (showing === 'stopped') {
    return noted(
      placeholder(),
      'Saffron stopped drawing SVGs in this window. Close it and open it again to draw them.',
    )
  }

  if (rendering === 'none') return noted(placeholder(), unshownMessage(inscription))

  const url = rendering === 'preview' ? inscription.previewUrl : inscription.contentUrl

  if (!url) {
    return noted(
      placeholder(),
      'Saffron previews this kind of content only from the built-in ord server.',
    )
  }

  const frame = (
    <div class={frameClass}>
      <InscriptionFrame
        inscription={inscription}
        url={url}
        rendering={rendering}
        variant={variant}
        onFailure={() => setFailed(true)}
      />
    </div>
  )

  if (rendering !== 'preview') return frame

  // Only the detail view frames a preview, and a send takes that view's place instead of rising
  // over it, so a preview's code is gone before the user types a recipient: it could otherwise
  // take the focus, and with it every key.
  return noted(
    frame,
    'Untrusted code made by the inscriber. It can read what you type into it and change what you copy.',
  )
}

// A coin row's square: the image itself, else what kind of content it is.
export function InscriptionIcon({ inscription }: { inscription: ThumbnailInscription }) {
  const [failed, setFailed] = useState(false)
  const rendering = contentRendering(inscription.contentType)
  const mark = (
    <>
      {failed && <RetryOnFront onRetry={() => setFailed(false)} />}
      <span class="font-mono text-[9px] font-semibold">{contentKind(inscription.contentType)}</span>
    </>
  )

  if (failed || (rendering !== 'raster' && rendering !== 'svg')) return mark
  if (rendering === 'svg' && svgShowing(inscription.id) !== 'drawable') return mark

  return (
    <InscriptionFrame
      inscription={inscription}
      url={inscription.contentUrl}
      rendering={rendering}
      variant="icon"
      onFailure={() => setFailed(true)}
    />
  )
}

function noted(media: ComponentChild, note: string, tone = 'text-content-muted') {
  return (
    <div class="flex flex-col gap-1.5">
      {media}
      <p class={`text-xs ${tone}`}>{note}</p>
    </div>
  )
}

function actioned(media: ComponentChild, label: string, onClick: () => void) {
  return (
    <div class="flex flex-col gap-1.5">
      {media}
      <div>
        <Button variant="secondary" size="small" onClick={onClick}>
          {label}
        </Button>
      </div>
    </div>
  )
}

// An inscription is framed once its place comes near what the page shows, so a long list loads the
// tiles a user can see, not every one. A frame made is kept: one that left the page while its SVG
// drew could never answer. A teardown removes every sandbox frame in the page, then frames those
// again under a new key. So does a change of theme or palette, which would otherwise load the page
// again in the same frame, where an SVG being drawn could no longer answer.
const noopLookAgain = () => undefined

function InscriptionFrame(props: InscriptionFrameProps) {
  if (props.variant === 'full') {
    return (
      <span class="block size-full">
        <NearSandboxFrame {...props} lookAgain={noopLookAgain} />
      </span>
    )
  }

  return <LazyInscriptionFrame {...props} />
}

function LazyInscriptionFrame(props: InscriptionFrameProps) {
  const { target, near, lookAgain } = useNearView<HTMLSpanElement>()

  return (
    <span ref={target} class="block size-full">
      {near && <NearSandboxFrame {...props} lookAgain={lookAgain} />}
    </span>
  )
}

// Reads frameGeneration, theme and palette only once the tile has come near the view, so tiles
// that have never come near hold none of those subscriptions.
//
// A screen kept on the page behind another is hidden, and its frames with it. One that has drawn
// stays, so the screen comes back with its inscriptions shown. One still loading goes, and none is
// made while the screen is hidden, where a change of theme would make one: a hidden frame has no
// size, and an SVG drawn in it would be drawn at none. Behind a send every frame goes (section 12
// of architecture.md). A tile whose frame went is watched again when the screen is back in front,
// and framed once it is near what the page shows, so a list scrolled through frames what it shows
// then, not every tile it ever did.
function NearSandboxFrame({
  lookAgain,
  ...props
}: InscriptionFrameProps & { lookAgain: () => void }) {
  const generation = frameGeneration.value
  const place = useScreenPlace()
  const [drawnFrame, setDrawnFrame] = useState<string | null>(null)
  const frameWent = useRef(false)
  const currentTheme = theme.value
  const currentPalette = palette.value
  const frame = generation === null ? null : `${generation} ${currentTheme} ${currentPalette}`

  if (place === 'behind-send' || (place === 'behind' && drawnFrame !== frame)) {
    frameWent.current = true
  }

  useLayoutEffect(() => {
    if (place === 'front' && frameWent.current) lookAgain()
  }, [place])

  if (frame === null || frameWent.current) return null

  return (
    <SandboxFrame
      key={frame}
      {...props}
      theme={currentTheme}
      palette={currentPalette}
      onDrawn={(drawn) => setDrawnFrame(drawn ? frame : null)}
    />
  )
}

// One shared window listener routes sandbox completion replies by frame window, removing each
// frame once it replies (or unmounts) and detaching from window whenever no frame is waiting.
const pendingFrames = new Map<MessageEventSource, () => void>()
let listeningForFrames = false

// A message is read only once its window is known to be a frame that is waiting.
function onSandboxMessage(event: MessageEvent): void {
  const { source } = event
  const finished = source ? pendingFrames.get(source) : undefined

  if (!source || !finished || event.data !== sandboxFinished) return

  pendingFrames.delete(source)

  if (pendingFrames.size === 0) {
    window.removeEventListener('message', onSandboxMessage)
    listeningForFrames = false
  }

  finished()
}

function watchSandboxFinish(target: Window, onFinish: () => void): () => void {
  pendingFrames.set(target, onFinish)

  if (!listeningForFrames) {
    window.addEventListener('message', onSandboxMessage)
    listeningForFrames = true
  }

  return () => {
    if (pendingFrames.get(target) !== onFinish) return

    pendingFrames.delete(target)

    if (pendingFrames.size === 0 && listeningForFrames) {
      window.removeEventListener('message', onSandboxMessage)
      listeningForFrames = false
    }
  }
}

// The inscription renders in the sandbox page, an opaque origin with its own strict CSP. The
// popup starts fetching from ord as soon as the tile is framed, overlapping network I/O with the
// iframe's load, and transfers the bytes as soon as both are ready so none of them wait in the
// popup; an SVG's page keeps them until its turn to draw. The page answers only with one fixed
// message once it has finished, which reveals the frame smoothly and ends an SVG's draw turn.
// Only the detail view's frame takes focus or clicks; a dialog would otherwise focus a tile's
// frame as it opens. A frame takes content only as it loads, so a caller showing another
// inscription in its place keys it.
function SandboxFrame({
  inscription,
  url,
  rendering,
  variant,
  theme: frameTheme,
  palette: framePalette,
  onFailure,
  onDrawn,
}: SandboxFrameProps) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const [delivery] = useState(() => ({
    request: new AbortController(),
    loaded: false,
    content: null as SandboxContent | null,
    delivered: false,
    stopWatching: null as (() => void) | null,
  }))

  function deliverIfReady() {
    if (delivery.delivered || !delivery.loaded || !delivery.content) return

    const target = frame.current?.contentWindow

    if (!target) return

    const content = delivery.content

    delivery.delivered = true
    delivery.content = null

    if (content.rendering === 'preview') {
      post(target, content)
      setReady(true)
      return
    }

    delivery.stopWatching = watchSandboxFinish(target, () => setReady(true))
    post(target, content, [content.bytes])

    if (content.rendering !== 'svg') return

    requestSvgDraw(
      {
        inscriptionId: inscription.id,
        priority: variant === 'full',
        start: () => {
          const shown = frame.current?.contentWindow ?? null

          if (shown) post(shown, sandboxDraw)

          return shown
        },
      },
      delivery.request.signal,
    )
  }

  useLayoutEffect(() => {
    fetchSandboxContent(url, rendering, variant, delivery.request.signal)
      .then((content) => {
        if (delivery.request.signal.aborted) return

        delivery.content = content
        deliverIfReady()
      })
      .catch(() => {
        if (!delivery.request.signal.aborted) onFailure()
      })

    return () => {
      delivery.stopWatching?.()
      delivery.stopWatching = null
      delivery.request.abort()
      delivery.content = null
    }
  }, [delivery])

  // Before paint, so a screen that opens in the frame this one drew in, or left in, finds what
  // has drawn as it is.
  useLayoutEffect(() => {
    if (!ready) return

    onDrawn(true)

    return () => onDrawn(false)
  }, [ready])

  return (
    <span class="relative block size-full">
      {!ready && (
        <span
          class="pointer-events-none absolute inset-0 bg-surface-raised motion-safe:animate-pulse"
          aria-hidden="true"
        />
      )}
      <iframe
        ref={frame}
        src={sandboxPageUrl(frameTheme, framePalette)}
        title={inscriptionLabel(inscription)}
        sandbox="allow-scripts"
        referrerpolicy="no-referrer"
        inert={variant !== 'full'}
        onLoad={() => {
          delivery.loaded = true
          deliverIfReady()
        }}
        class={`block size-full border-0 transition-opacity duration-150 motion-reduce:transition-none ${ready ? 'opacity-100' : 'opacity-0'}`}
      />
    </span>
  )
}

async function fetchSandboxContent(
  url: string,
  rendering: SandboxContent['rendering'],
  variant: InscriptionVariant,
  signal: AbortSignal,
): Promise<SandboxContent> {
  // Asked first, so a preview ord can't answer shows Saffron's error, not Chrome's error page.
  if (rendering === 'preview') {
    await requestFromOrd(url, 'HEAD', signal)
    return { rendering, url }
  }

  const response = await requestFromOrd(url, 'GET', signal)

  if (!response.body) throw new Error('ord answered the content with no body')

  return { rendering, bytes: await readContent(response.body, rendering, variant), variant }
}

async function requestFromOrd(url: string, method: string, signal: AbortSignal) {
  const response = await fetchWithoutRedirects(url, {
    method,
    signal,
    referrerPolicy: 'no-referrer',
  })

  if (!response.ok) throw new Error(`ord answered ${url} with ${response.status}`)

  return response
}

// The page's origin is opaque, so no target origin can name it.
function post(
  target: Window,
  message: SandboxContent | typeof sandboxDraw,
  transfer: Transferable[] = [],
): void {
  target.postMessage(message, '*', transfer)
}

function unshownMessage({ contentType, number }: ThumbnailInscription): string {
  if (contentType) return "Saffron doesn't preview this kind of content."
  if (number !== null) return 'This inscription has no content type.'

  return "Saffron hasn't read this inscription's details yet."
}
