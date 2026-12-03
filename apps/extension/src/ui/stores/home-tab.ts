import { pageKeys } from '../../shared/storage-keys'
import type { WalletSnapshot } from '../../shared/wallet-types'
import { activityPending } from '../format/activity'

export const homeTabs = ['activity', 'coins', 'inscriptions'] as const

export type HomeTab = (typeof homeTabs)[number]

export const homeTabLabels: Record<HomeTab, string> = {
  activity: 'Activity',
  coins: 'Coins',
  inscriptions: 'Inscriptions',
}

const firstHomeTab: HomeTab = 'activity'

// Inscriptions shows only for a wallet that holds one, so it stays out of the way otherwise.
export function offeredHomeTabs(current: WalletSnapshot | null): HomeTab[] {
  const holdsInscriptions = (current?.inscriptions.length ?? 0) > 0

  return homeTabs.filter((tab) => tab !== 'inscriptions' || holdsInscriptions)
}

// Activity's name is marked while a transaction of the wallet's waits to confirm, so that shows
// from the other tabs too.
export function homeTabWaits(tab: HomeTab, current: WalletSnapshot | null): boolean {
  return tab === 'activity' && (current?.activity.some(activityPending) ?? false)
}

export function shownHomeTab(chosen: HomeTab, offered: readonly HomeTab[]): HomeTab {
  return offered.includes(chosen) ? chosen : firstHomeTab
}

// Home opens on the tab it showed last, kept in the pages' localStorage like the theme.
export function storedHomeTab(): HomeTab {
  const stored = localStorage.getItem(pageKeys.homeTab)

  return homeTabs.find((candidate) => candidate === stored) ?? firstHomeTab
}

export function storeHomeTab(tab: HomeTab): void {
  localStorage.setItem(pageKeys.homeTab, tab)
}
