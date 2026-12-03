const minute = 60
const hour = 60 * minute
const day = 24 * hour
const week = 7 * day

// Recent times read as a short age, like 5m or 6d; older ones as a short date, with the year only
// when it isn't this year's.
export function formatRelativeTime(unixSeconds: number, nowMilliseconds = Date.now()): string {
  const elapsed = Math.max(0, Math.floor(nowMilliseconds / 1000) - unixSeconds)

  if (elapsed < minute) return 'Now'
  if (elapsed < hour) return `${Math.floor(elapsed / minute)}m`
  if (elapsed < day) return `${Math.floor(elapsed / hour)}h`
  if (elapsed < week) return `${Math.floor(elapsed / day)}d`

  const date = new Date(unixSeconds * 1000)
  const thisYear = date.getFullYear() === new Date(nowMilliseconds).getFullYear()

  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: thisYear ? undefined : 'numeric',
  })
}

export function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' })
}

export function formatDateTime(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}
