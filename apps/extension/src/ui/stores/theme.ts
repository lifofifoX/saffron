import { effect, signal } from '@preact/signals'
import { pageKeys } from '../../shared/storage-keys'
import {
  type Palette,
  palettes,
  showTheme,
  storedPalette,
  storedTheme,
  type Theme,
  themes,
} from './stored-theme'

export const themeLabels: Record<Theme, string> = {
  dark: 'Dark',
  light: 'Light',
  system: 'System',
}

export const paletteLabels: Record<Palette, string> = {
  mulberry: 'Mulberry',
  graphite: 'Graphite',
}

export const theme = signal<Theme>('dark')
export const palette = signal<Palette>('mulberry')

// Every open page follows a choice made on any of them. Reads from the root dataset when
// `startPage` already applied the stored choice so mount avoids duplicate localStorage reads.
export function watchTheme(): void {
  const { theme: currentTheme, palette: currentPalette } = document.documentElement.dataset

  theme.value = themes.find((candidate) => candidate === currentTheme) ?? storedTheme()
  palette.value = palettes.find((candidate) => candidate === currentPalette) ?? storedPalette()

  effect(() => {
    const nextTheme = theme.value
    const nextPalette = palette.value

    if (
      document.documentElement.dataset.theme !== nextTheme ||
      document.documentElement.dataset.palette !== nextPalette
    ) {
      showTheme(nextTheme, nextPalette)
    }
  })

  window.addEventListener('storage', (event) => {
    if (event.key === pageKeys.theme) theme.value = storedTheme()
    if (event.key === pageKeys.palette) palette.value = storedPalette()
  })
}

export function setTheme(next: Theme): void {
  localStorage.setItem(pageKeys.theme, next)
  theme.value = next
}

export function setPalette(next: Palette): void {
  localStorage.setItem(pageKeys.palette, next)
  palette.value = next
}
