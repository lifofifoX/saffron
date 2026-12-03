const minute = 60
const hour = 60 * minute
const day = 24 * hour
const week = 7 * day

export const minimumFeeRate = 0.001
export const maximumFeeRate = 5000

const typedFeePattern = /^\d+(?:\.\d*)?$/

function groupDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function formatBitcoin(sats: number): string {
  const absolute = Math.abs(sats)
  const fraction = String(absolute % 1e8)
    .padStart(8, '0')
    .replace(/0+$/, '')
  const whole = groupDigits(String(Math.floor(absolute / 1e8)))

  return fraction ? `${whole}.${fraction}` : whole
}

export function formatSats(sats: number): string {
  return `${groupDigits(String(sats))} SATS`
}

export function formatFeeRate(rate: number): string {
  const digits = rate < 1 ? 3 : 2

  return `${rate.toLocaleString('en-US', { maximumFractionDigits: digits })} sat/vB`
}

export function stepFeeRate(
  input: string,
  direction: 1 | -1,
  large: boolean,
  start = minimumFeeRate,
): string {
  const trimmed = input.trim()
  const current = typedFeePattern.test(trimmed) ? Number(trimmed) : start
  const hundredths = Math.round(current * 100) + direction * (large ? 100 : 1)

  return String(Math.min(maximumFeeRate, Math.max(minimumFeeRate, hundredths / 100)))
}

export function signed(sats: number): string {
  if (sats < 0) return `−${formatBitcoin(sats)}`

  return sats > 0 ? `+${formatBitcoin(sats)}` : formatBitcoin(sats)
}

export function count(number: number, noun: string): string {
  return `${number.toLocaleString('en-US')} ${noun}${number === 1 ? '' : 's'}`
}

export function inscriptionNoun(number: number): string {
  return number === 1 ? 'inscription' : 'inscriptions'
}

export function shortAddress(text: string): string {
  return `${text.slice(0, 8)}…${text.slice(-6)}`
}

export function shortTransaction(text: string): string {
  return `${text.slice(0, 8)}…${text.slice(-8)}`
}

export function shortOutpoint(text: string, output: number): string {
  return `${text.slice(0, 8)}…${text.slice(-4)}:${output}`
}

// Groups of four, with the two at each end standing out, as the wallet writes an address.
export function grouped(text: string, emphasizesEnds = true): string {
  const groups = text.match(/.{1,4}/g) ?? []

  return groups
    .map((each, place) => {
      const atAnEnd = place < 2 || place >= groups.length - 2

      return `<span${emphasizesEnds && atAnEnd ? ' class="ends"' : ''}>${each}</span>`
    })
    .join('')
}

// What a visitor typed, made safe to write into the page.
export function clean(text: string): string {
  return text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`)
}

// A recent time as a short age, like 5m or 6d, and an older one as a short date, as the wallet
// writes them.
export function formatAge(time: Date, now = new Date()): string {
  const elapsed = Math.max(0, Math.floor((now.getTime() - time.getTime()) / 1000))

  if (elapsed < minute) return 'Now'
  if (elapsed < hour) return `${Math.floor(elapsed / minute)}m`
  if (elapsed < day) return `${Math.floor(elapsed / hour)}h`
  if (elapsed < week) return `${Math.floor(elapsed / day)}d`

  return time.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(time.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
}

export function formatDateTime(time: Date): string {
  return time.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}
