import type { RemoteAppState, Settings, VaultStatus } from './wallet-types'

// What Saffron answers while it isn't unlocked, and all a page keeps at a lock: the vault's status
// and the settings, and nothing of a wallet.
export function lockedAppState(vault: VaultStatus, settings: Settings): RemoteAppState {
  return {
    vault: { ...vault, unlocked: false },
    settings,
    wallets: [],
    activeWalletId: null,
    coinLabels: {},
    stalledInscriptions: [],
    primaryOrdinalsAddress: null,
    addressBook: [],
  }
}
