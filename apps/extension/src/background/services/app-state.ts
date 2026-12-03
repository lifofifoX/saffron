import { lockedAppState } from '../../shared/locked-state'
import type { RemoteAppState } from '../../shared/wallet-types'
import { restoreSnapshots } from '../state/snapshot-store'
import { loadWalletState } from '../state/state-store'
import { accountStateFor, addressBookFor, summarizeWallet } from '../state/wallet-state'
import { primaryOfSeveral } from './ordinals-addresses'
import { LockedError, vaultStatus, watchForLock } from './session'
import { loadSettings } from './settings'
import { ensureSeedFingerprints } from './wallets'

export async function appState(): Promise<RemoteAppState> {
  const lockedDuringRead = watchForLock()
  const [vault, settings] = await Promise.all([vaultStatus(), loadSettings()])

  if (!vault.unlocked) return lockedAppState(vault, settings)

  let state: Awaited<ReturnType<typeof loadWalletState>>

  try {
    state = await ensureSeedFingerprints(await loadWalletState())
    await restoreSnapshots(state.wallets.map((wallet) => wallet.id))
  } catch (error) {
    if (error instanceof LockedError) return lockedAppState(vault, settings)

    throw error
  }

  if (lockedDuringRead()) return lockedAppState(vault, settings)

  const record = state.wallets.find((wallet) => wallet.id === state.activeWalletId)
  const accountState = record ? accountStateFor(state, record.id, settings.network) : null

  return {
    vault,
    settings,
    wallets: state.wallets.map(summarizeWallet),
    activeWalletId: state.activeWalletId,
    coinLabels: accountState?.coinLabels ?? {},
    stalledInscriptions: accountState?.stalledInscriptions ?? [],
    primaryOrdinalsAddress:
      record && accountState ? primaryOfSeveral(record, settings.network, accountState) : null,
    addressBook: addressBookFor(state, settings.network),
  }
}
