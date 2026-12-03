import type { PasskeySummary } from '../../shared/wallet-types'
import { formatDate } from '../format/time'

// Older builds saved these placeholders instead of naming the authenticator.
const legacyOnboardingLabel = 'Saffron wallet'
const legacyDatedLabel = /^Passkey \d+\s*[./-]\s*\d+\s*[./-]\s*\d+\.?$/
const securityKeyTransports = new Set(['usb', 'nfc', 'ble', 'smart-card'])

export function platformBiometric(userAgent = currentUserAgent()): string | null {
  if (/Macintosh|Mac OS X|iPhone|iPad/i.test(userAgent)) return 'Touch ID'
  if (/Windows/i.test(userAgent)) return 'Windows Hello'

  return null
}

// How a passkey or platform biometric reads as a general unlock option on this OS.
export function passkeyMethodLabel(userAgent?: string): string {
  const biometric = platformBiometric(userAgent)

  return biometric ? `${biometric} or passkey` : 'Passkey'
}

export function usePasskeyInsteadLabel(userAgent?: string): string {
  const biometric = platformBiometric(userAgent)

  return biometric ? `Use ${biometric} or a passkey instead` : 'Use a passkey instead'
}

export function addPasskeySheetTitle(hasPasskeys: boolean, userAgent?: string): string {
  if (hasPasskeys) return 'Add another passkey'

  const biometric = platformBiometric(userAgent)

  return biometric ? `Add ${biometric} or a passkey` : 'Add a passkey'
}

// Name saved when a passkey is enrolled, from what WebAuthn reports about the authenticator.
export function enrolledPasskeyLabel(
  attachment: string | null | undefined,
  transports: readonly string[],
  userAgent?: string,
): string {
  if (attachment === 'platform' || (attachment == null && transports.includes('internal'))) {
    return platformBiometric(userAgent) ?? 'This device'
  }

  if (transports.some((transport) => securityKeyTransports.has(transport))) {
    return 'Security key'
  }

  if (attachment === 'cross-platform' && transports.includes('hybrid')) {
    return 'Phone or tablet'
  }

  return 'Passkey'
}

// How an enrolled passkey row reads in Settings: its name and quiet detail line.
export function describePasskey(
  passkey: Pick<PasskeySummary, 'label' | 'createdAt'>,
  userAgent?: string,
): { title: string; detail: string | null } {
  const stored = passkey.label.trim()
  const isLegacy =
    stored === '' || stored === legacyOnboardingLabel || legacyDatedLabel.test(stored)
  const title = isLegacy ? passkeyMethodLabel(userAgent) : stored
  const parts: string[] = []

  if (!/passkey/i.test(title)) parts.push('Passkey')
  if (passkey.createdAt > 0) parts.push(`Added ${formatDate(Math.floor(passkey.createdAt / 1000))}`)

  return { title, detail: parts.length > 0 ? parts.join(' · ') : null }
}

function currentUserAgent(): string {
  return typeof navigator === 'undefined' ? '' : navigator.userAgent
}
