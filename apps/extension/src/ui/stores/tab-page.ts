import { signal } from '@preact/signals'
import { browser } from 'wxt/browser'

// Saffron's page in a tab, for what the toolbar popup can't do. Chrome asks which device a page may
// use only in a tab, so connecting a Ledger opens one. And Chrome closes the popup as soon as it
// loses focus, which would drop a new recovery phrase, kept in memory only, the moment the user
// switches apps to save it: so making a wallet opens one too.
export type TabTask = 'connect-ledger' | 'create-wallet' | 'wallet'

const tabPage = '/ledger.html'
const createWalletHash = '#create'
const walletHash = '#wallet'

export const tabTask = signal<TabTask>('connect-ledger')

// What the tab was opened for, taken from its address once, as it loads. A tab opened to make a
// wallet is the wallet's own page from then on: a reload, or Chrome opening the tab again, would
// otherwise make a second phrase in place of one already saved.
export function takeTabTask(): TabTask {
  const { hash } = window.location

  if (hash === walletHash) return 'wallet'
  if (hash !== createWalletHash) return 'connect-ledger'

  window.history.replaceState(null, '', walletHash)

  return 'create-wallet'
}

export async function openTab(task: 'connect-ledger' | 'create-wallet'): Promise<void> {
  const page = browser.runtime.getURL(tabPage)

  await browser.tabs.create({ url: task === 'create-wallet' ? `${page}${createWalletHash}` : page })
}
