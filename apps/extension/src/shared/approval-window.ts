export const approvalWindow = {
  width: 380,
  height: 640,
  margin: 16,
  toolbarOffset: 80,
} as const

export type WindowFrame = {
  left?: number | undefined
  top?: number | undefined
  width?: number | undefined
  height?: number | undefined
  state?: string | undefined
}

export type ScreenArea = {
  availLeft: number
  availTop: number
  availWidth: number
  availHeight: number
}

// Top right of the browser window that asked, under the toolbar.
export function besideToolbar(
  browserWindow: WindowFrame | undefined,
  popupWidth: number = approvalWindow.width,
  popupHeight: number = approvalWindow.height,
  area?: ScreenArea,
): { left: number; top: number } | null {
  const { left, top, width, height, state } = browserWindow ?? {}

  if (state === 'minimized' || left === undefined || top === undefined || width === undefined) {
    return null
  }

  const rawLeft = Math.round(left + width - popupWidth - approvalWindow.margin)
  const rawTop = Math.round(top + approvalWindow.toolbarOffset)

  // Without screen bounds, only place the popup when it stays within the browser window's frame
  // so it can't spill onto an adjacent display.
  if (!area) {
    if (height === undefined || rawLeft < left || rawTop + popupHeight > top + height) {
      return null
    }

    return { left: rawLeft, top: rawTop }
  }

  return {
    left: Math.round(
      within(rawLeft, area.availLeft, area.availLeft + area.availWidth - popupWidth),
    ),
    top: Math.round(within(rawTop, area.availTop, area.availTop + area.availHeight - popupHeight)),
  }
}

function within(value: number, lowest: number, highest: number): number {
  return Math.max(lowest, Math.min(value, highest))
}
