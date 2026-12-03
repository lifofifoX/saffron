import { appState, followActiveWallet, refreshAppState } from '../stores/app'
import { resetToStart } from '../stores/start-screen'

// Another page, such as the popup, the Ledger tab or an approval window, can unlock Saffron or add
// or switch wallets, so a page that stays open, such as the side panel, reads the state again when
// it's back in focus. An unlock elsewhere starts it over, as one here does.
export function watchFocus(): void {
  window.addEventListener('focus', () => {
    readAgain().catch(() => undefined)
  })
}

async function readAgain(): Promise<void> {
  const current = appState.value

  if (current?.vault.unlocked) return followActiveWallet()

  const wasLocked = Boolean(current?.vault.exists && !current.vault.unlocked)

  await refreshAppState()

  if (wasLocked && appState.value?.vault.unlocked) resetToStart()
}
