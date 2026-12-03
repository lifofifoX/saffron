import { svgContentType } from './content'

type Fit = 'contain' | 'cover'

type Placement = { x: number; y: number; width: number; height: number }

// Where a picture of that natural size sits in the box, centred, as object-fit places it. A picture
// Chrome gives no natural size fills the box.
export function fitPlacement(
  naturalWidth: number,
  naturalHeight: number,
  boxWidth: number,
  boxHeight: number,
  fit: Fit,
): Placement {
  if (!naturalWidth || !naturalHeight) return { x: 0, y: 0, width: boxWidth, height: boxHeight }

  const widthScale = boxWidth / naturalWidth
  const heightScale = boxHeight / naturalHeight
  const scale =
    fit === 'cover' ? Math.max(widthScale, heightScale) : Math.min(widthScale, heightScale)
  const width = naturalWidth * scale
  const height = naturalHeight * scale

  return { x: (boxWidth - width) / 2, y: (boxHeight - height) / 2, width, height }
}

// An SVG is drawn once, at the box's size in device pixels, and shows as a still picture: it runs no
// scripts, loads nothing, and nothing of it is left to animate or draw again. A software canvas pays
// the whole cost before the bitmap leaves it, so the page answers only once it is paid. One that
// doesn't load shows nothing.
export async function drawSvg(root: HTMLElement, bytes: ArrayBuffer, fit: Fit): Promise<void> {
  const url = URL.createObjectURL(new Blob([bytes], { type: svgContentType }))
  const image = new Image()

  try {
    await loaded(image, url)
    root.replaceChildren(drawnCanvas(root, image, fit))
  } catch {
    root.replaceChildren()
  } finally {
    image.src = ''
    URL.revokeObjectURL(url)
  }
}

// The load event comes whether or not the page is on screen.
function loaded(image: HTMLImageElement, url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    image.addEventListener('load', () => resolve(), { once: true })
    image.addEventListener('error', () => reject(new Error('The SVG did not load')), { once: true })
    image.src = url
  })
}

function drawnCanvas(root: HTMLElement, image: HTMLImageElement, fit: Fit): HTMLCanvasElement {
  const box = root.getBoundingClientRect()
  const width = Math.max(1, Math.round(box.width * devicePixelRatio))
  const height = Math.max(1, Math.round(box.height * devicePixelRatio))
  const placement = fitPlacement(image.naturalWidth, image.naturalHeight, width, height, fit)
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { willReadFrequently: true })

  if (!context) throw new Error('No 2D context')

  context.drawImage(image, placement.x, placement.y, placement.width, placement.height)

  const shown = root.ownerDocument.createElement('canvas')
  const renderer = shown.getContext('bitmaprenderer')

  if (!renderer) throw new Error('No bitmap renderer')

  shown.width = width
  shown.height = height
  renderer.transferFromImageBitmap(canvas.transferToImageBitmap())

  return shown
}
