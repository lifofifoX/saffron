import { browser } from 'wxt/browser'
import { clearClipboardMessage, clipboardClearSeconds } from '../../shared/clipboard'
import { onLock } from './session'

export const clearClipboardAlarm = 'clear-clipboard'

let clearing: Promise<void> | null = null

// An alarm, not a timer: the popup closes as soon as the user switches apps to paste, and the
// service worker may sleep before the minute is up.
export async function clearClipboardLater(): Promise<void> {
  await browser.alarms.create(clearClipboardAlarm, {
    when: Date.now() + clipboardClearSeconds * 1000,
  })
}

export async function clearClipboardIfPending(): Promise<void> {
  if (!(await browser.alarms.get(clearClipboardAlarm))) return

  await clearClipboard()
}

export function clearClipboard(): Promise<void> {
  clearing ??= blankClipboard().finally(() => {
    clearing = null
  })

  return clearing
}

// The service worker has no clipboard, so a hidden offscreen page blanks it.
async function blankClipboard(): Promise<void> {
  await browser.alarms.clear(clearClipboardAlarm)
  await browser.offscreen.createDocument({
    url: browser.runtime.getURL('/offscreen.html'),
    reasons: ['CLIPBOARD'],
    justification: 'Clear a copied recovery phrase from the clipboard',
  })

  try {
    const cleared = await browser.runtime.sendMessage({ type: clearClipboardMessage })

    if (cleared !== true) throw new Error('Saffron could not clear the clipboard')
  } finally {
    await browser.offscreen.closeDocument()
  }
}

onLock(() => {
  clearClipboardIfPending()
})
