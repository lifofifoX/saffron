import type { WalletNetwork } from './wallet-types'

export const localKeys = {
  vault: 'vault',
  walletState: 'wallet-state',
  settings: 'settings',
  walletSecret: (walletId: string) => `wallet-secret:${walletId}`,
  sealedSnapshot: (walletId: string, network: WalletNetwork) =>
    `sealed-snapshot:${walletId}:${network}`,
}

// The extension pages' own localStorage, read before the service worker answers.
export const pageKeys = {
  theme: 'theme',
  palette: 'palette',
  homeTab: 'home-tab',
  coinSort: 'coin-sort',
  collectionSort: 'collection-sort',
}

const snapshotPrefix = 'snapshot:'
const walletTotalsPrefix = 'wallet-totals:'

export const sessionKeys = {
  dataKey: 'data-key',
  lastActivityAt: 'last-activity-at',
  pendingPlan: 'pending-plan',
  unansweredPlan: 'unanswered-plan',
  pendingSpends: 'pending-spends',
  lastReads: 'last-reads',
  sitePauses: 'site-pauses',
  siteDocuments: 'site-documents',
  pendingAccountEvent: 'pending-account-event',
  siteTransactions: 'site-transactions',
  popupMemory: 'popup-memory',
  portalHandoffs: 'portal-handoffs',
  shownPaymentAddress: 'shown-payment-address',
  walletTotals: (network: WalletNetwork) => `${walletTotalsPrefix}${network}`,
  snapshot: (walletId: string, network: WalletNetwork) => `${snapshotPrefix}${walletId}:${network}`,
}

// What a lock keeps, so the wallets show their last balances again right after unlocking, and
// sites' open pages still hear events.
export function survivesLock(key: string): boolean {
  return (
    key.startsWith(snapshotPrefix) ||
    key.startsWith(walletTotalsPrefix) ||
    key === sessionKeys.siteDocuments ||
    key === sessionKeys.pendingAccountEvent
  )
}
