import { signal } from '@preact/signals'

export type PortalTheme = 'dark' | 'light'

const storageKey = 'saffron.portal.theme'

function readStoredTheme(): PortalTheme {
  try {
    return localStorage.getItem(storageKey) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export const portalTheme = signal<PortalTheme>('dark')

export function applyPortalTheme(theme: PortalTheme): void {
  portalTheme.value = theme

  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme
  }
}

export function initPortalTheme(): void {
  applyPortalTheme(readStoredTheme())
}

export function togglePortalTheme(): void {
  const next: PortalTheme = portalTheme.value === 'dark' ? 'light' : 'dark'

  applyPortalTheme(next)

  try {
    localStorage.setItem(storageKey, next)
  } catch {
    // Ignore storage errors when localStorage is unavailable.
  }
}
