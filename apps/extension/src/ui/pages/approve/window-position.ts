import { browser } from 'wxt/browser'
import { besideToolbar } from '../../../shared/approval-window'

// openWindow places the popup at the top right of the browser window when it can. The page can
// read its screen bounds and move into place if Chrome had to open it elsewhere.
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
