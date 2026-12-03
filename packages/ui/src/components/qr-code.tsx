import { useMemo } from 'preact/hooks'
import encodeQR from 'qr'

const quietZoneModules = 4 // the QR standard's quiet zone, white whatever surrounds the code
const errorCorrection = 'medium'

type QrCodeProps = {
  value: string
  label: string
  class: string
}

// Dark modules on white whatever the theme, which is what cameras read.
export function QrCode({ value, label, class: className }: QrCodeProps) {
  const { size, path } = useMemo(() => qrPath(value), [value])

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      class={`bg-white text-ink-950 ${className}`}
      shape-rendering="crispEdges"
    >
      <path d={path} fill="currentColor" />
    </svg>
  )
}

// One rectangle per run of dark modules in a row.
export function qrPath(value: string): { size: number; path: string } {
  const modules = encodeQR(value, 'raw', { ecc: errorCorrection, border: quietZoneModules })
  const segments: string[] = []

  for (const [row, cells] of modules.entries()) {
    let start = -1

    for (let column = 0; column <= cells.length; column++) {
      if (cells[column] && start === -1) start = column
      if (cells[column] || start === -1) continue

      segments.push(`M${start} ${row}h${column - start}v1h${start - column}z`)
      start = -1
    }
  }

  return { size: modules.length, path: segments.join('') }
}
