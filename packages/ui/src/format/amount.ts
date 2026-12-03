const satsPerBitcoin = 100_000_000n

export function formatBitcoin(sats: bigint, { grouped = true } = {}): string {
  const sign = sats < 0n ? '-' : ''
  const absolute = sats < 0n ? -sats : sats
  const whole = (absolute / satsPerBitcoin).toString()
  const fraction = (absolute % satsPerBitcoin).toString().padStart(8, '0').replace(/0+$/, '')
  const integer = grouped ? groupDigits(whole) : whole

  return fraction === '' ? `${sign}${integer}` : `${sign}${integer}.${fraction}`
}

export function formatSats(sats: bigint): string {
  const sign = sats < 0n ? '-' : ''
  const absolute = sats < 0n ? -sats : sats

  return `${sign}${groupDigits(absolute.toString())}`
}

function groupDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

const bitcoinAmountPattern = /^(\d{1,8})(?:\.(\d{0,8}))?$/

type BitcoinAmountParse = { sats: bigint; error: null } | { sats: null; error: string }

export function parseBitcoinAmount(input: string): BitcoinAmountParse {
  const trimmed = input.trim()

  if (trimmed.includes(',')) return { sats: null, error: 'Use a dot for decimals, without commas' }

  const match = bitcoinAmountPattern.exec(trimmed)

  if (!match) return { sats: null, error: 'Enter an amount in BTC' }

  const whole = BigInt(match[1] ?? '0')
  const fraction = BigInt((match[2] ?? '').padEnd(8, '0'))

  return { sats: whole * satsPerBitcoin + fraction, error: null }
}
