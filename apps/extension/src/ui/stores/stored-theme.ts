import { pageKeys } from '../../shared/storage-keys'

export const themes = ['dark', 'light', 'system'] as const
export const palettes = ['mulberry', 'graphite'] as const

export type Theme = (typeof themes)[number]
export type Palette = (typeof palettes)[number]

// The choices live in the pages' localStorage, which a page reads before its first paint, so
// no page flashes another theme or palette while the service worker wakes.
export function storedTheme(): Theme {
  const stored = localStorage.getItem(pageKeys.theme)

  return themes.find((candidate) => candidate === stored) ?? 'dark'
}

export function storedPalette(): Palette {
  const stored = localStorage.getItem(pageKeys.palette)

  return palettes.find((candidate) => candidate === stored) ?? 'mulberry'
}

// The page's root names the theme and the palette its stylesheet draws.
export function showTheme(theme: Theme, palette: Palette): void {
  document.documentElement.dataset.theme = theme
  document.documentElement.dataset.palette = palette
}
