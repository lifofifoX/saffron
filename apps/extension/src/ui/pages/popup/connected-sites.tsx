import { groupClass, Notice } from '@saffron/ui'
import { useEffect, useState } from 'preact/hooks'
import { appState, errorMessage, perform } from '../../stores/app'
import { SettingsSection } from './settings-section'

// Sites connected to the active wallet on this network. Disconnecting one takes effect at once;
// it can connect again only through its own request.
export function ConnectedSites() {
  const [sites, setSites] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const walletId = appState.value?.activeWalletId
  const network = appState.value?.settings.network

  async function run(action: () => Promise<unknown>) {
    setError(null)

    try {
      await action()
      setSites(await perform('sites.list', null))
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  useEffect(() => {
    if (walletId) run(async () => undefined)
  }, [walletId, network])

  if (!walletId || sites === null) return null

  return (
    <SettingsSection title="Connected sites">
      {sites.length === 0 ? (
        <p class="text-sm text-content-muted">None</p>
      ) : (
        <ul aria-label="Connected sites" class={`flex flex-col divide-y divide-line ${groupClass}`}>
          {sites.map((site) => (
            <li
              key={site}
              class="flex min-h-10 items-center justify-between gap-3 px-3 py-2 text-sm"
            >
              <span class="min-w-0 break-all">{site}</span>
              <button
                type="button"
                onClick={() => run(() => perform('sites.disconnect', { origin: site }))}
                aria-label={`Disconnect ${site}`}
                class="text-xs font-semibold text-content-muted hover:text-danger"
              >
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <Notice>{error}</Notice>}
    </SettingsSection>
  )
}
