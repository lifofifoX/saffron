import { browser } from 'wxt/browser'

const margin = 16
const toolbarOffset = 80

// Chrome refuses to open a window mostly off screen, and the service worker can't see the screen,
// so the approval window moves itself: to the top right of the browser window that asked, under
// the toolbar, kept on its own screen. Like any move, it starts Approve's wait again as it lands.
export async function moveBesideToolbar(): Promise<void> {
  const [current, browserWindow] = await Promise.all([
    browser.windows.getCurrent(),
    browser.windows.getLastFocused({ windowTypes: ['normal'] }),
  ])
  const { left, top, width } = browserWindow

  if (current.id === undefined || left === undefined || top === undefined || width === undefined) {
    return
  }

  const area = screen as Screen & { availLeft: number; availTop: number }
  const popupWidth = current.width ?? window.outerWidth
  const popupHeight = current.height ?? window.outerHeight

  await browser.windows.update(current.id, {
    left: within(
      left + width - popupWidth - margin,
      area.availLeft,
      area.availLeft + area.availWidth - popupWidth,
    ),
    top: within(top + toolbarOffset, area.availTop, area.availTop + area.availHeight - popupHeight),
  })
}

function within(value: number, lowest: number, highest: number): number {
  return Math.max(lowest, Math.min(value, highest))
}
