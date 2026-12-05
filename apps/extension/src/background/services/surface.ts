import { browser } from 'wxt/browser'
import type { Surface } from '../../shared/surface'
import { loadSettings } from './settings'

// Chrome opens the side panel on a toolbar click only while the action has no popup.
export async function applyToolbarSurface(surface?: Surface): Promise<void> {
  const toolbarOpens = surface ?? (await loadSettings()).toolbarOpens

  await Promise.all([
    browser.action.setPopup({ popup: toolbarOpens === 'popup' ? 'popup.html' : '' }),
    browser.sidePanel.setPanelBehavior({
      openPanelOnActionClick: toolbarOpens === 'side-panel',
    }),
  ])
}
