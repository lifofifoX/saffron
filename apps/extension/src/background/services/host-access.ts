import { browser } from 'wxt/browser'
import { buildNetwork, endpointHostPatterns, endpointsFor } from '../../config/network'
import { isProviderOrigin } from '../../config/provider'
import type { Settings } from '../../shared/wallet-types'

export const hostAccessMessage = 'Allow Saffron to reach these servers, then save again.'

// Hosts granted for custom endpoints are given back once the endpoints no longer use them. Chrome keeps the
// manifest's hosts and every host the content scripts run on (every https host, and the local
// ones), lists those with the granted ones, and refuses to remove any of them.
export async function removeUnusedHostAccess(settings: Settings): Promise<void> {
  const required = new Set(browser.runtime.getManifest().host_permissions ?? [])
  const inUse = new Set(endpointHostPatterns(endpointsFor(settings, buildNetwork())))
  const { origins = [] } = await browser.permissions.getAll()
  const unused = origins.filter(
    (origin) => !required.has(origin) && !inUse.has(origin) && !isScriptedHost(origin),
  )

  if (unused.length > 0) await browser.permissions.remove({ origins: unused })
}

function isScriptedHost(pattern: string): boolean {
  return isProviderOrigin(new URL(pattern.replace(/\*$/, '')))
}
