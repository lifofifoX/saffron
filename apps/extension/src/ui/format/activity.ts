import type { ActivityEntry } from '../../shared/wallet-types'
import { confirmationsLabel } from './confirmations'
import { formatRelativeTime } from './time'

export type ActivityDirection = 'received' | 'sent' | 'moved'

export const activityDirectionLabels: Record<ActivityDirection, string> = {
  received: 'Received',
  sent: 'Sent',
  moved: 'Moved',
}

export function activityDirection(entry: ActivityEntry): ActivityDirection {
  const net = BigInt(entry.netValue)

  if (net > 0n) return 'received'
  if (net < 0n) return 'sent'

  return 'moved'
}

export function activityPending(entry: ActivityEntry): boolean {
  return entry.confirmations === 0
}

// A row's line under its title: Pending, else its block's age, else its confirmations until
// Esplora gives the block's time.
export function activityWhen(entry: ActivityEntry, nowMilliseconds = Date.now()): string {
  if (activityPending(entry)) return 'Pending'
  if (entry.blockTime !== null) return formatRelativeTime(entry.blockTime, nowMilliseconds)

  return confirmationsLabel(entry.confirmations)
}
