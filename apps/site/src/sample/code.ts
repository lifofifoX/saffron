import { share, step } from './made-up'

const size = 29

function eye(x: number, y: number): string {
  return `M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}h5v5h-5zM${x + 2} ${y + 2}h3v3h-3z`
}

function inCorner(x: number, y: number): boolean {
  return (x < 8 && y < 8) || (x > size - 9 && y < 8) || (x < 8 && y > size - 9)
}

// Drawn to look like a QR code and made of noise, so nothing can scan it into an address.
export function code(text: string): string {
  let state = [...text].reduce((sum, letter) => step(sum + letter.charCodeAt(0)), 7)
  let cells = eye(0, 0) + eye(size - 7, 0) + eye(0, size - 7)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      state = step(state)

      if (inCorner(x, y) || share(state) < 0.5) continue

      cells += `M${x} ${y}h1v1h-1z`
    }
  }

  return `
    <svg class="popup-code" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="A sample code">
      <path fill-rule="evenodd" d="${cells}"/>
    </svg>`
}
