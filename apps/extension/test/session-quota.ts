import { vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'

// chrome.storage.session.QUOTA_BYTES. Chrome counts the estimated in-memory size
// of what is stored, which is larger than its JSON, so this check is the lenient one.
export const sessionQuotaBytes = 10_485_760

// Like Chrome, a write that would take session storage past its quota throws and
// stores nothing.
export function enforceSessionQuota(): void {
  const session = fakeBrowser.storage.session
  const set = session.set.bind(session)

  vi.spyOn(session, 'set').mockImplementation(async (items) => {
    const stored = { ...(await session.get(null)), ...items }
    const size = Object.entries(stored).reduce(
      (total, [key, value]) => total + key.length + JSON.stringify(value).length,
      0,
    )

    if (size > sessionQuotaBytes) {
      throw new Error('Session storage quota bytes exceeded. Values were not stored.')
    }

    return set(items)
  })
}
