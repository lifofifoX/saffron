const minute = 60
const hour = 60 * minute
const day = 24 * hour
const week = 7 * day

// A date's `toLocale…String` builds a formatter on every call, which costs more than the rest of
// a list row's render, so each format's is built when it is first asked for and used again. A
// formatter keeps the time zone it was built in, so it is built anew once the clock's offset has
// changed, as it has for a page left open while its computer moved to another zone.
function reused(options: Intl.DateTimeFormatOptions): () => Intl.DateTimeFormat {
  let built: { formatter: Intl.DateTimeFormat; offset: number } | null = null

  return () => {
    const offset = new Date().getTimezoneOffset()

    if (built?.offset !== offset) {
      built = { formatter: new Intl.DateTimeFormat(undefined, options), offset }
    }

    return built.formatter
  }
}

// A time no date can hold is written as the date writes itself, where a formatter would throw.
function written(format: Intl.DateTimeFormat, date: Date): string {
  return Number.isNaN(date.getTime()) ? String(date) : format.format(date)
}

const dayFormat = reused({ month: 'short', day: 'numeric' })
const dayAndYearFormat = reused({ month: 'short', day: 'numeric', year: 'numeric' })
const dateFormat = reused({ dateStyle: 'medium' })
const dateAndTimeFormat = reused({ dateStyle: 'medium', timeStyle: 'short' })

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

  return written(thisYear ? dayFormat() : dayAndYearFormat(), date)
}

export function formatDate(unixSeconds: number): string {
  return written(dateFormat(), new Date(unixSeconds * 1000))
}

export function formatDateTime(unixSeconds: number): string {
  return written(dateAndTimeFormat(), new Date(unixSeconds * 1000))
}
