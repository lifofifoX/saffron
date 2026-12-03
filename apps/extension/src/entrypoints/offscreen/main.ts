import { browser } from 'wxt/browser'
import { clearClipboardMessage } from '../../shared/clipboard'

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== browser.runtime.id || sender.tab) return false
  if ((message as { type?: unknown } | null)?.type !== clearClipboardMessage) return false

  document.addEventListener(
    'copy',
    (event) => {
      event.clipboardData?.setData('text/plain', '')
      event.preventDefault()
    },
    { once: true },
  )
  sendResponse(document.execCommand('copy'))

  return true
})
