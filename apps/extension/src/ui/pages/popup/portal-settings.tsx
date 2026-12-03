import { Badge, groupClass, Notice } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { defaultPortalOf, isOwnPortal, portalsOf } from '../../../config/portal'
import type { Settings } from '../../../shared/wallet-types'
import { errorMessage, perform, refreshAppState } from '../../stores/app'
import { SettingsSection } from './settings-section'

// Saffron's own portal and those the user trusted by signing in there. The default one opens a
// miniscript wallet that isn't at a portal yet; removing a portal stops its requests until the user signs in
// there again.
export function PortalSettings({ settings }: { settings: Settings }) {
  const [error, setError] = useState<string | null>(null)
  const portals = portalsOf(settings.trustedPortals)
  const preferred = defaultPortalOf(settings.defaultPortal)

  async function run(action: () => Promise<unknown>) {
    setError(null)

    try {
      await action()
      await refreshAppState()
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  return (
    <SettingsSection title="Portals">
      <ul aria-label="Portals" class={`flex flex-col divide-y divide-line ${groupClass}`}>
        {portals.map((portal) => (
          <li
            key={portal}
            class="flex min-h-10 items-center justify-between gap-3 px-3 py-2 text-sm"
            data-testid="portal-row"
          >
            <span class="flex min-w-0 flex-col">
              <span class="break-all">{portal}</span>
              {isOwnPortal(portal) && (
                <span class="text-xs text-content-muted">Saffron's portal</span>
              )}
            </span>
            <span class="flex shrink-0 items-center gap-3">
              {portal === preferred ? (
                <Badge tone="accent">Default</Badge>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    run(() => perform('settings.setDefaultPortal', { origin: portal }))
                  }
                  aria-label={`Make ${portal} the default portal`}
                  class="text-xs font-semibold text-content-muted hover:text-content"
                >
                  Make default
                </button>
              )}
              {!isOwnPortal(portal) && (
                <button
                  type="button"
                  onClick={() => run(() => perform('settings.forgetPortal', { origin: portal }))}
                  aria-label={`Remove ${portal}`}
                  class="text-xs font-semibold text-content-muted hover:text-danger"
                >
                  Remove
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p class="text-xs text-content-muted">
        The default portal opens a miniscript wallet that isn't at a portal yet.
      </p>
      {error && <Notice>{error}</Notice>}
    </SettingsSection>
  )
}
