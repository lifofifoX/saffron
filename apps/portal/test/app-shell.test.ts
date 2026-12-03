import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppShell } from '../src/ui/shell/app-shell'
import { initPortalTheme, portalTheme } from '../src/ui/theme'
import { addressSession, ledgerSession, saffronSession } from './session-fixture'

const { window, document } = parseHTML(
  '<!doctype html><html><body><div id="root"></div></body></html>',
)

Object.assign(globalThis, { window, document })

function root(): Element {
  const container = document.querySelector('#root')

  if (!container) throw new Error('The test document has no root')

  return container
}

describe('the portal app shell', () => {
  beforeEach(async () => {
    localStorage.clear()
    initPortalTheme()
    await act(() => {
      render(
        h(AppShell, { session: saffronSession, route: { kind: 'home' }, children: null }),
        root(),
      )
    })
  })

  afterEach(async () => {
    await act(() => {
      render(null, root())
    })
  })

  it('switches the theme with a single icon button in the header and keeps it out of the account menu', async () => {
    const toggles = root().querySelectorAll('button[aria-label^="Switch to "]')

    expect(toggles).toHaveLength(1)
    expect(root().querySelector('header button[aria-label="Switch to light theme"]')).not.toBeNull()
    expect(root().querySelector('aside button[aria-label^="Switch to "]')).toBeNull()

    const account = root().querySelector('[data-testid="portal-account"]')

    expect(account?.textContent).toBe('Saffron 73c5da0a')
    expect(account?.getAttribute('title')).toBe('Master key fingerprint')
    expect(account?.className).not.toContain('font-mono')
    expect(account?.querySelector('.font-mono')?.textContent).toBe('73c5da0a')

    const accountItems = [
      ...root().querySelectorAll('[role="menu"][aria-label="Account"] [role="menuitem"]'),
    ].map((item) => item.textContent)

    expect(accountItems).toEqual(['Sign out'])

    await act(() => {
      ;(toggles[0] as HTMLButtonElement).click()
    })

    expect(portalTheme.value).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(root().querySelector('header button[aria-label="Switch to dark theme"]')).not.toBeNull()
  })

  it('shows Ledger sessions by source and monospace fingerprint, and address sessions by shortened address', async () => {
    await act(() => {
      render(null, root())
      render(
        h(AppShell, { session: ledgerSession, route: { kind: 'home' }, children: null }),
        root(),
      )
    })

    const ledgerAccount = root().querySelector('[data-testid="portal-account"]')

    expect(ledgerAccount?.textContent).toBe('Ledger 73c5da0a')
    expect(ledgerAccount?.getAttribute('title')).toBe('Master key fingerprint')
    expect(ledgerAccount?.className).not.toContain('font-mono')
    expect(ledgerAccount?.querySelector('.font-mono')?.textContent).toBe('73c5da0a')

    await act(() => {
      render(null, root())
      render(
        h(AppShell, { session: addressSession, route: { kind: 'home' }, children: null }),
        root(),
      )
    })

    const addressAccount = root().querySelector('[data-testid="portal-account"]')

    expect(addressAccount?.textContent).toMatch(/^bcrt1q.+….{6}$/)
    expect(addressAccount?.getAttribute('title')).toBeNull()
    expect(addressAccount?.querySelector('.font-mono')?.textContent).toBe(
      addressAccount?.textContent,
    )
  })
})
