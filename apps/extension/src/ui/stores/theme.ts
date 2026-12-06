import { effect, signal } from '@preact/signals'
import { pageKeys } from '../../shared/storage-keys'
import { type Palette, showTheme, storedPalette, storedTheme, type Theme } from './stored-theme'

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

// Every open page follows a choice made on any of them.
export function watchTheme(): void {
  theme.value = storedTheme()
  palette.value = storedPalette()

  effect(() => showTheme(theme.value, palette.value))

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
