import { browser } from 'wxt/browser'
import { defineBackground } from 'wxt/utils/define-background'
import { handlers } from '../background/handlers'
import { approvalWindowClosed } from '../background/provider/approvals'
import { handleConnection } from '../background/provider/provider-port'
import { tabClosed } from '../background/provider/site-documents'
import { createRouter } from '../background/router'
import { clearClipboard, clearClipboardAlarm } from '../background/services/clipboard'
import { showLockState } from '../background/services/lock-icon'
import {
  lock,
  lockIfIdle,
  onLock,
  onUnlock,
  recordOperationActivity,
} from '../background/services/session'
import { applyToolbarSurface } from '../background/services/surface'
import { requireActiveWallet } from '../background/services/wallets'

const autoLockAlarm = 'auto-lock'

export default defineBackground(() => {
  const router = createRouter(handlers, {
    extensionId: browser.runtime.id,
    extensionOrigin: browser.runtime.getURL('/'),
    beforeOperation: recordOperationActivity,
    activeWalletId: async () => (await requireActiveWallet()).id,
  })

  browser.runtime.onMessage.addListener(router)
  browser.runtime.onConnect.addListener(handleConnection)
  browser.windows.onRemoved.addListener(approvalWindowClosed)
  browser.tabs.onRemoved.addListener(tabClosed)
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === autoLockAlarm) lockIfIdle()
    if (alarm.name === clearClipboardAlarm) clearClipboard()
  })
  browser.idle.onStateChanged.addListener((state) => {
    if (state === 'locked') lock()
  })
  // Only an unlocked Saffron needs the alarm, so a locked one doesn't wake every minute. Chrome
  // drops the session, and so the unlock, whenever it could drop the alarm.
  onUnlock(() => {
    browser.alarms.create(autoLockAlarm, { periodInMinutes: 1 })
    showLockState()
  })
  onLock(() => {
    browser.alarms.clear(autoLockAlarm)
    showLockState()
  })
  browser.runtime.onStartup.addListener(() => applyToolbarSurface())
  browser.runtime.onInstalled.addListener(() => applyToolbarSurface())
  // Chrome opens local storage to content scripts unless told otherwise, and so to whatever runs
  // in the renderer of a page the bridge is in: the sealed vault, and the settings in the clear.
  browser.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  browser.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  showLockState()
})
