import { previewPolicy } from '../config/content-security-policy'
import { type SandboxContent, sandboxDraw, sandboxFinished, textPreviewCharacters } from './content'
import { drawSvg } from './draw-svg'

type SvgContent = Extract<SandboxContent, { rendering: 'svg' }>
type ShownContent = Exclude<SandboxContent, SvgContent>
type ByteContent = Extract<ShownContent, { bytes: ArrayBuffer }>

// Not the inscription's own label: bytes handed over as a raster image are never read as an SVG,
// however Chrome would parse that label.
const rasterBlobType = 'application/octet-stream'

// Only the popup that framed the page may hand it content. The page shows it at once, except an SVG,
// which it keeps until the popup says to draw. Once it has finished with the content, it answers
// with one fixed message that carries nothing else.
export function watchContent(page: Window, root: HTMLElement): void {
  let kept: SvgContent | null = null

  async function finishes(message: SandboxContent | typeof sandboxDraw): Promise<boolean> {
    if (message === sandboxDraw) {
      if (!kept) return false

      const { bytes, variant } = kept

      kept = null
      await drawSvg(root, bytes, variant === 'icon' ? 'cover' : 'contain')

      return true
    }

    if (message.rendering === 'svg') {
      kept = message
      return false
    }

    renderInscription(root, message)

    return true
  }

  page.addEventListener('message', async (event) => {
    if (event.source !== page.parent) return
    if (await finishes(event.data)) page.parent.postMessage(sandboxFinished, '*')
  })
}

export function renderInscription(root: HTMLElement, content: ShownContent): void {
  root.replaceChildren(contentElement(root.ownerDocument, content))
}

function contentElement(document: Document, content: ShownContent): HTMLElement {
  if (content.rendering === 'preview') return previewFrame(document, content.url)
  if (content.rendering === 'text') return textElement(document, content)

  return rasterElement(document, content)
}

let utf8Decoder: TextDecoder | null = null

// Raster images stay an <img>, so GIF, APNG and WebP animate.
function rasterElement(document: Document, { bytes, variant }: ByteContent) {
  const image = document.createElement('img')
  const fit = variant === 'icon' ? 'object-cover' : 'object-contain'
  const url = URL.createObjectURL(new Blob([bytes], { type: rasterBlobType }))
  const revoke = () => URL.revokeObjectURL(url)

  image.decoding = 'async'
  image.src = url
  image.alt = ''
  image.className = fit
  image.addEventListener('load', revoke, { once: true })
  image.addEventListener('error', revoke, { once: true })

  return image
}

function textElement(document: Document, { bytes, variant }: ByteContent) {
  const text = document.createElement('p')
  const overflow = variant === 'full' ? 'overflow-auto' : 'overflow-hidden'

  utf8Decoder ??= new TextDecoder()
  text.className = overflow
  text.textContent = utf8Decoder.decode(bytes).slice(0, textPreviewCharacters[variant])

  return text
}

// Chrome loads the preview only if ord's policy for it is at least as strict as previewPolicy.
function previewFrame(document: Document, url: string) {
  const frame = document.createElement('iframe')

  frame.src = url
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('csp', previewPolicy)
  frame.setAttribute('referrerpolicy', 'no-referrer')

  return frame
}
