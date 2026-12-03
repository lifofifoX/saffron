import { navigate, resetTo } from './navigation'
import { surface } from './surface'
import { tabTask } from './tab-page'
import { startDraft } from './wallet-draft'

let newWalletAsked = false

// A tab opened to connect a Ledger is there for that, so a lock, an unlock or a reset takes it back
// to that screen. Every other page starts over at Home.
export function resetToStart(): void {
  newWalletAsked = false

  if (surface.value !== 'tab' || tabTask.value !== 'connect-ledger') {
    resetTo({ name: 'home' })
    return
  }

  resetTo({ name: 'connect-ledger' })
  startDraft('ledger')
}

// A tab opened to make a wallet starts on it once, as the page loads. A lock since leaves it at
// Home, and loading while Saffron is locked starts nothing (dropNewWalletRequest).
export function startOnNewWallet(): void {
  resetToStart()
  navigate({ name: 'welcome' })
  newWalletAsked = true
}

// The unlock screen is no place to start from: once it shows, the request is gone, however
// Saffron is unlocked.
export function dropNewWalletRequest(): void {
  newWalletAsked = false
}

export function takeNewWalletRequest(): boolean {
  const asked = newWalletAsked

  newWalletAsked = false

  return asked
}
