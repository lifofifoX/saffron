// What the popup hands the inscription sandbox page and what the page answers, how much of the
// content the popup reads, and how each content type shows: drawn from bytes by the page, as ord's
// preview framed inside it, or as its content type alone ('none').
export type InscriptionVariant = 'icon' | 'thumbnail' | 'full'

export type Rendering = 'raster' | 'svg' | 'text' | 'preview' | 'none'

type ByteRendering = Extract<Rendering, 'raster' | 'svg' | 'text'>

export type SandboxContent =
  | { rendering: 'raster' | 'text'; bytes: ArrayBuffer; variant: InscriptionVariant }
  | { rendering: 'svg'; bytes: ArrayBuffer; variant: InscriptionVariant }
  | { rendering: 'preview'; url: string }

// An SVG's page keeps its content until the popup tells it to draw. The page's one answer, once it
// has finished with the content, carries nothing else.
export const sandboxDraw = 'draw'
export const sandboxFinished = 'finished'

export const svgContentType = 'image/svg+xml'

export const textPreviewCharacters: Record<InscriptionVariant, number> = {
  icon: 120,
  thumbnail: 120,
  full: 4000,
}

// UTF-8 takes at most four bytes a character, so text is read only as far as the view shows it.
const textBytesPerCharacter = 4

// More than any inscription's body. ord passes an inscription's own content-encoding through, so a
// few hundred bytes on the wire can unpack to gigabytes.
const imageByteLimit = 4 * 1024 * 1024

// WHATWG JavaScript MIME types (https://mimesniff.spec.whatwg.org/#javascript-mime-type).
export const javascriptMediaTypePattern =
  /^(?:application\/(?:x-)?(?:ecma|java)script|text\/(?:(?:x-)?(?:ecma|java)script|javascript1\.[0-5]|jscript|livescript))$/

// RFC 6839 / RFC 7464 JSON, JSON text sequences and structured `+json` media types.
export const jsonMediaTypePattern = /^application\/(?:json(?:-seq)?|[^/\s]+\+json)$/

// Text, Markdown, CSS, YAML and Python are text alongside JavaScript and JSON.
const otherTextContentPattern = /^(?:text\/(?:plain|markdown|css|x-python)|application\/yaml)$/

// ord's previews of these name no default source, and those of PDFs and models load scripts from
// other hosts, so Chrome refuses them under previewPolicy.
const unpreviewedContentPattern = /^(application\/pdf$|font\/|model\/)/

export function mediaTypeOf(contentType: string): string {
  return contentType.split(';')[0]?.trim().toLowerCase() ?? ''
}

// An inscription with no type, or one whose details aren't read yet, could be any of those, so it
// shows by ID. An image is told by the type before any parameters, in any case. A label Chrome would
// read as SVG but this test doesn't is handed over as a raster image, which shows nothing.
export function contentRendering(contentType: string | null): Rendering {
  if (!contentType) return 'none'

  const mediaType = mediaTypeOf(contentType)

  if (mediaType === svgContentType) return 'svg'
  if (mediaType.startsWith('image/')) return 'raster'
  if (
    javascriptMediaTypePattern.test(mediaType) ||
    jsonMediaTypePattern.test(mediaType) ||
    otherTextContentPattern.test(mediaType)
  ) {
    return 'text'
  }
  if (unpreviewedContentPattern.test(mediaType)) return 'none'

  return 'preview'
}

// Reads no further than the limit and cancels the rest: text past it is cut, an image past it fails.
export async function readContent(
  body: ReadableStream<Uint8Array>,
  rendering: ByteRendering,
  variant: InscriptionVariant,
): Promise<ArrayBuffer> {
  const limit =
    rendering === 'text' ? textPreviewCharacters[variant] * textBytesPerCharacter : imageByteLimit
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0

  for (;;) {
    const { done, value } = await reader.read()

    if (done) return joined(chunks, length)

    const kept = value.subarray(0, limit - length)

    chunks.push(kept)
    length += kept.length

    if (kept.length === value.length) continue

    await reader.cancel()

    if (rendering !== 'text') throw new Error('The image is too large to show')

    return joined(chunks, length)
  }
}

function joined(chunks: Uint8Array[], length: number): ArrayBuffer {
  if (chunks.length === 1) {
    const [only] = chunks
    if (
      only &&
      only.byteOffset === 0 &&
      only.byteLength === only.buffer.byteLength &&
      only.buffer instanceof ArrayBuffer
    ) {
      return only.buffer
    }
  }

  const bytes = new Uint8Array(length)
  let offset = 0

  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }

  return bytes.buffer
}

// The page can't read the popup's theme or palette, so they come in the address, before the first
// paint.
export function sandboxPageUrl(theme: string, palette: string): string {
  return `/inscription.html?theme=${theme}&palette=${palette}`
}
