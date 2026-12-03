import { defaultEndpoints, networkForMode } from '@saffron/chain'
import type { MiniscriptNetwork } from '@saffron/miniscript'

// The one network this build's wallets are on.
export const portalNetwork: MiniscriptNetwork = networkForMode(import.meta.env.MODE)

// One Worker serves the portal and the relay, so the relay answers at the page's own origin: each
// wallet's events, the account API and the index of backups on chain. Locally the dev server passes the
// relay's paths on to it (vite.config.ts).
export function relayOrigin(): string {
  return location.origin
}

// The portal's own origin, which its sign-in text and every member statement name.
export function portalOrigin(): string {
  return location.origin
}

export function esploraUrl(network: MiniscriptNetwork): string {
  return defaultEndpoints[network].esploraUrl
}

export function ordUrl(network: MiniscriptNetwork): string {
  return defaultEndpoints[network].ordUrl
}
