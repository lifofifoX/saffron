import {
  gapLimit,
  lastIssuableIndex,
  lastRecoverableIndex,
  lastScannedIndex,
  networks,
  parseAddress,
} from '@saffron/core'
import type { WalletNetwork } from '../../shared/wallet-types'
import { storedUsedIndexes, withReservedReceiveIndexes } from '../state/address-indexes'
import { loadWalletState, stateUpdatesSettled } from '../state/state-store'
import { accountStateFor, type WalletState } from '../state/wallet-state'
import { requireSameSession } from './session'
import { shownPaymentIndex, updateAddresses } from './shown-address'
import { walletAddresses } from './wallet-addresses'

type Reservation = 'reserve' | 'market-payout'

// Local payouts need their exact indexes. A restore warning only needs one match per wallet.
export async function localPayouts(
  state: WalletState,
  network: WalletNetwork,
  outputs: readonly { address: string | null }[],
  purpose: Reservation | 'past-restore-window',
) {
  const payouts: { id: string; name: string; indexes: number[] }[] = []
  const reserving = purpose !== 'past-restore-window'
  const paid = new Set(outputs.flatMap(({ address }) => (address === null ? [] : [address])))
  if (paid.size === 0) return payouts

  const bitcoinNetwork = networks[network]
  const paidTypes = new Set(
    [...paid].flatMap((address) => {
      try {
        return [parseAddress(address, bitcoinNetwork).outputType]
      } catch {
        return []
      }
    }),
  )

  for (const wallet of state.wallets) {
    if (wallet.kind === 'private-key' || (wallet.kind !== 'mnemonic' && wallet.network !== network))
      continue
    // Standard wallets receive on p2wpkh, and miniscript wallets on p2wsh or p2tr, so skip wallets
    // whose output type cannot match (avoiding loading the miniscript WASM engine unnecessarily).
    if (wallet.kind === 'miniscript') {
      if (!paidTypes.has('p2wsh') && !paidTypes.has('p2tr')) continue
    } else if (!paidTypes.has('p2wpkh')) {
      continue
    }
    const current = accountStateFor(state, wallet.id, network)
    // A seller payout or royalty can name an earlier issued address.
    const first =
      purpose === 'reserve'
        ? shownPaymentIndex(current)
        : purpose === 'market-payout'
          ? 0
          : lastRecoverableIndex(current.confirmedReceiveIndex) + 1
    const used = storedUsedIndexes(current)
    const lastKnown = lastScannedIndex(used.receive, gapLimit, used.handedOutReceive)
    const last = reserving ? Math.min(lastKnown, lastIssuableIndex) : lastKnown
    if (first > last) continue
    const addresses = await walletAddresses(wallet, bitcoinNetwork)
    const indexes: number[] = []
    for (let index = last; index >= first; index -= 1) {
      if (!paid.has(addresses.payment('receive', index).address)) continue
      indexes.push(index)
      if (!reserving) break
    }
    if (indexes.length) payouts.push({ id: wallet.id, name: wallet.name, indexes })
  }
  return payouts
}

// A signature can be broadcast elsewhere, and Esplora may never answer a broadcast. Advance
// Receive before either leaves Saffron, and keep those addresses out of its copy and QR flows.
export async function reserveLocalPayouts(
  network: WalletNetwork,
  outputs: readonly { address: string | null }[],
  lockedSince: () => boolean,
  purpose: Reservation = 'reserve',
): Promise<void> {
  const payouts = await localPayouts(await loadWalletState(), network, outputs, purpose)
  for (const { id, indexes } of payouts) {
    await updateAddresses(id, network, (account) => {
      requireSameSession(lockedSince)
      return withReservedReceiveIndexes(account, indexes)
    })
  }
  await stateUpdatesSettled()
  requireSameSession(lockedSince)
}
