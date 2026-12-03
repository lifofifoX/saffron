import { browser } from 'wxt/browser'
import { loadSettings } from './settings'

// Chrome opens the side panel on a toolbar click only while the action has no popup.
export async function applyToolbarSurface(): Promise<void> {
  const { toolbarOpens } = await loadSettings()

  await browser.action.setPopup({ popup: toolbarOpens === 'popup' ? 'popup.html' : '' })
  await browser.sidePanel.setPanelBehavior({
    openPanelOnActionClick: toolbarOpens === 'side-panel',
  })
}
