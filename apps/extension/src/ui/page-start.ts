import { askForAppState, askForPopupMemory } from './stores/early-state'
import { showTheme, storedPalette, storedTheme } from './stores/stored-theme'

// What a wallet page does as its first script runs, before its app's scripts load: it asks the
// service worker for the app state, reads popup memory in parallel when needed, and shows the
// stored theme and palette.
export function startPage(remembers = true, withSnapshot = true): void {
  askForAppState(withSnapshot)

  if (remembers) askForPopupMemory()

  showTheme(storedTheme(), storedPalette())
}
