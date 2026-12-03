import { signal } from '@preact/signals'
import { browser } from 'wxt/browser'
import type { Surface } from '../../shared/surface'

// The Ledger page opens in a tab, which Chrome asks about devices in.
export const surface = signal<Surface | 'tab'>('popup')

let windowId: number | undefined

// Whether this page is the toolbar's popup itself, which Chrome closes as soon as it loses focus.
// The side panel stays open, and so does the popup's page opened in a tab.
export async function closesOnBlur(): Promise<boolean> {
  return surface.value === 'popup' && (await browser.tabs.getCurrent()) === undefined
}

// Chrome opens the side panel only from within a click, so the window is looked up
// before one happens.
export function watchWindow(): void {
  browser.windows.getCurrent().then((current) => {
    windowId = current.id
  })
}

export async function openSidePanel(): Promise<void> {
  if (windowId === undefined) throw new Error("Saffron couldn't find its window")

  await browser.sidePanel.open({ windowId })
  window.close()
}
