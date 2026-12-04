import { browser } from 'wxt/browser'
import { besideToolbar } from '../../../shared/approval-window'

// openWindow places the popup at the top right of the browser window when it can; this clamps it
// onto its screen (which the service worker can't read) and moves it if Chrome had to open it
// unplaced. Skipping the update when it already landed avoids resetting Approve's settle wait.
export async function moveBesideToolbar(): Promise<void> {
  const [current, browserWindow] = await Promise.all([
    browser.windows.getCurrent(),
    browser.windows.getLastFocused({ windowTypes: ['normal'] }),
  ])

  if (current.id === undefined) return

  const area = screen as Screen & { availLeft: number; availTop: number }
  const popupWidth = current.width ?? window.outerWidth
  const popupHeight = current.height ?? window.outerHeight
  const target = besideToolbar(browserWindow, popupWidth, popupHeight, area)

  if (!target || (current.left === target.left && current.top === target.top)) return

  await browser.windows.update(current.id, target)
}
