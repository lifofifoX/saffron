import { highestIndex, lastRecoverableIndex, networks } from '@saffron/core'
import type { WalletNetwork } from '../../shared/wallet-types'
import { loadWalletState, stateUpdatesSettled } from '../state/state-store'
import { accountStateFor } from '../state/wallet-state'
import { requireSameSession } from './session'
import { shownPaymentIndex, updateAddresses } from './shown-address'
import { walletAddresses } from './wallet-addresses'

// A signature can be broadcast elsewhere, and Esplora may never answer a broadcast. Advance
// Receive before either leaves Saffron. Only the unissued end of each wallet's gap can move it.
export async function reserveLocalPayouts(
  network: WalletNetwork,
  outputs: readonly { address: string | null }[],
  lockedSince: () => boolean,
): Promise<void> {
  const paid = new Set(outputs.flatMap(({ address }) => (address === null ? [] : [address])))
  const state = await loadWalletState()
  for (const wallet of state.wallets) {
    if (wallet.kind === 'private-key' || (wallet.kind !== 'mnemonic' && wallet.network !== network))
      continue
    const current = accountStateFor(state, wallet.id, network)
    const first = shownPaymentIndex(current)
    const last = lastRecoverableIndex(highestIndex(current.usedReceiveIndexes))
    const addresses = await walletAddresses(wallet, networks[network])
    for (let index = last; index >= first; index -= 1) {
      if (!paid.has(addresses.payment('receive', index).address)) continue
      await updateAddresses(wallet.id, network, (account) => {
        requireSameSession(lockedSince)
        return { ...account, reservedReceiveIndex: Math.max(index, account.reservedReceiveIndex) }
      })
      break
    }
  }
  await stateUpdatesSettled()
  requireSameSession(lockedSince)
}
