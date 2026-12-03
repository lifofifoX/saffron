import type { Settings, WalletNetwork } from '../shared/wallet-types'

// The local API the tests' build asks, `pnpm --filter @saffron/api dev`.
export const localCollectionsApiUrl = 'http://127.0.0.1:8789'

// Saffron's collections API for each network (`apps/api`). Mainnet's isn't hosted yet, so a mainnet
// build asks none.
const collectionsApiUrls: Record<WalletNetwork, string | null> = {
  mainnet: null,
  regtest: localCollectionsApiUrl,
}

export function hasCollectionsApi(network: WalletNetwork): boolean {
  return collectionsApiUrls[network] !== null
}

// The API Saffron asks about a network's inscriptions: none with collections switched off.
export function collectionsApiFor(settings: Settings, network: WalletNetwork): string | null {
  return settings.collections ? collectionsApiUrls[network] : null
}
