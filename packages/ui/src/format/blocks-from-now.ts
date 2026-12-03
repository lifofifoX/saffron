import { averageBlockSeconds } from '@saffron/core'

// Blocks come about every 10 minutes, so these are rough guides, not dates.
export function describeBlocksFromNow(blocks: number): string {
  return `${describeBlockWait(blocks)} from now`
}

// "about 365 days"
export function describeBlockWait(blocks: number): string {
  const minutes = (blocks * averageBlockSeconds) / 60

  if (minutes < 120) return `about ${minutes} minutes`

  const hours = Math.round(minutes / 60)

  if (hours < 48) return `about ${hours} hours`

  const days = Math.round(hours / 24)

  if (days < 730) return `about ${days} days`

  return `about ${Math.round(days / 365)} years`
}
