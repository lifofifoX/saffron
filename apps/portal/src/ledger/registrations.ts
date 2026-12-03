// The HMAC a Ledger returns for a wallet it registered, kept in this browser by the device's
// fingerprint and the policy's id. It only lets a device with that seed skip registering the same
// policy again, so it isn't secret.
const storageKey = 'saffron-portal-ledger-registrations'
const entryKey = (fingerprint: string, policyId: string) => `${fingerprint}:${policyId}`

export function savedRegistration(fingerprint: string, policyId: string): string | null {
  const hmac = registrations()[entryKey(fingerprint, policyId)]

  return typeof hmac === 'string' ? hmac : null
}

export function saveRegistration(fingerprint: string, policyId: string, hmac: string): void {
  localStorage.setItem(
    storageKey,
    JSON.stringify({ ...registrations(), [entryKey(fingerprint, policyId)]: hmac }),
  )
}

function registrations(): Record<string, unknown> {
  const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}')

  return typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {}
}
