import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initPortalTheme, portalTheme, togglePortalTheme } from '../src/ui/theme'

describe('portal theme', () => {
  let dataset: Record<string, string | undefined>

  beforeEach(() => {
    localStorage.clear()
    dataset = {}
    vi.stubGlobal('document', { documentElement: { dataset } })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('defaults to dark (Mulberry) and persists toggles to light (Porcelain)', () => {
    initPortalTheme()
    expect(portalTheme.value).toBe('dark')
    expect(dataset.theme).toBe('dark')

    togglePortalTheme()
    expect(portalTheme.value).toBe('light')
    expect(dataset.theme).toBe('light')
    expect(localStorage.getItem('saffron.portal.theme')).toBe('light')

    togglePortalTheme()
    expect(portalTheme.value).toBe('dark')
    expect(dataset.theme).toBe('dark')
    expect(localStorage.getItem('saffron.portal.theme')).toBe('dark')
  })

  it('restores a previously stored light preference on init', () => {
    localStorage.setItem('saffron.portal.theme', 'light')
    initPortalTheme()
    expect(portalTheme.value).toBe('light')
    expect(dataset.theme).toBe('light')
  })
})
