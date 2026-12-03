// How consensus reads a spend path's locks: BIP68 for relative ones, BIP65 and BIP113 for absolute
// ones.

export const absoluteTimeThreshold = 500_000_000 // lock values from here on are Unix times
export const relativeTimeFlag = 0x0040_0000
export const relativeValueMask = 0xffff
export const relativeTimeUnit = 512 // seconds in one unit of a time-based relative lock
export const averageBlockSeconds = 600

// Saffron and the portal warn 30 days before a relative lock opens on a coin, or a tenth of the lock
// before when that is sooner, so a short lock doesn't warn from the coin's first confirmation.
export const openingNoticeSeconds = 30 * 86_400
export const openingNoticeShare = 0.1

export type RelativeLock = { kind: 'blocks'; blocks: number } | { kind: 'time'; seconds: number }

export type AbsoluteLock = { kind: 'height'; height: number } | { kind: 'time'; time: number }

export function relativeLockOf(older: number): RelativeLock {
  const value = older & relativeValueMask

  if ((older & relativeTimeFlag) === 0) return { kind: 'blocks', blocks: value }

  return { kind: 'time', seconds: value * relativeTimeUnit }
}

export function absoluteLockOf(after: number): AbsoluteLock {
  if (after < absoluteTimeThreshold) return { kind: 'height', height: after }

  return { kind: 'time', time: after }
}

export function countsTime(older: number): boolean {
  return relativeLockOf(older).kind === 'time'
}

// A wait in seconds, counting blocks at their average: for ordering waits, not for consensus.
export function roughSeconds(wait: RelativeLock): number {
  return wait.kind === 'blocks' ? wait.blocks * averageBlockSeconds : wait.seconds
}

export function withinOpeningNotice(wait: RelativeLock, lock: RelativeLock): boolean {
  const notice = Math.min(openingNoticeSeconds, roughSeconds(lock) * openingNoticeShare)

  return roughSeconds(wait) <= notice
}
