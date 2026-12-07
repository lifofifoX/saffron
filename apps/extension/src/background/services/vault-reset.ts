import { snapshotUpdatesSettled } from '../state/snapshot-store'
import { stateUpdatesSettled } from '../state/state-store'
import { clearStorage, sessionUpdatesSettled } from '../storage/extension-storage'
import { lock } from './session'
import { defaultToolbarOpens, loadSettings, settingsChangesSettled } from './settings'
import { applyToolbarSurface } from './surface'

// Locking first stops new state and snapshot writes; one already past its session check lands
// before the clear, and the second lock drops what it cached. A sync writes its state, then its
// snapshot, then its wallet's total in session storage, so the queues are waited for in that order.
// A read under way through a lock keeps nothing. A settings change under way lands before the
// clear too, so the next vault takes none of this one's trusted portals or servers from it.
export async function resetVault(): Promise<void> {
  await openPopupFromToolbar()
  await lock()
  await stateUpdatesSettled()
  await snapshotUpdatesSettled()
  await sessionUpdatesSettled()
  await settingsChangesSettled()
  await clearStorage('local')
  await clearStorage('session')
  await lock()
}

// Chrome keeps what the toolbar opens apart from the settings, and a reset leaves the settings
// saying the popup. A toolbar that opens the side panel is set back before anything is erased, so
// a reset that can't set it erases nothing; one that opens the popup already asks Chrome nothing.
async function openPopupFromToolbar(): Promise<void> {
  const { toolbarOpens } = await loadSettings()

  if (toolbarOpens !== defaultToolbarOpens) await applyToolbarSurface(defaultToolbarOpens)
}
