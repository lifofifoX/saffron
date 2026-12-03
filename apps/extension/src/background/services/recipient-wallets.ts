import { networks } from '@saffron/core'
import type { WalletNetwork } from '../../shared/wallet-types'
import { accountStateFor, needsBackup, type WalletState } from '../state/wallet-state'
import { storedUsedIndexes } from './address-discovery'
import { ordinalsIndexes } from './ordinals-addresses'
import { listedPaymentAddresses } from './receive'
import { matchedOwnAddresses } from './recipient-check'
import { ownAddressesOf, walletAddresses } from './wallet-addresses'

export type WalletLookup = {
  walletName: string
  ownAddress: ReturnType<typeof ownAddressesOf>
  knownAddresses: () => string[]
}

// A contact must be external, including while a local wallet still needs its backup.
// Compare lookalikes only with addresses that wallet can already show.
export async function walletLookupsFor(
  state: WalletState,
  network: WalletNetwork,
): Promise<WalletLookup[]> {
  const eligible = state.wallets.filter(
    (wallet) =>
      (wallet.kind !== 'ledger' && wallet.kind !== 'miniscript') || wallet.network === network,
  )
  return Promise.all(
    eligible.map(async (wallet) => {
      const addresses = await walletAddresses(wallet, networks[network])
      const account = accountStateFor(state, wallet.id, network)
      const used = storedUsedIndexes(account)
      return {
        walletName: wallet.name,
        ownAddress: ownAddressesOf({ addresses, used }),
        knownAddresses() {
          if (needsBackup(wallet)) return []
          const listedOrdinals = addresses.ordinalsChain ? ordinalsIndexes(account) : [0]
          const known = matchedOwnAddresses({ addresses, used, listedOrdinals })
          if (account.scanned && addresses.layout !== 'single-address') {
            for (const entry of listedPaymentAddresses(addresses, account)) {
              if (!entry.used && !entry.unavailable) known.push(entry.address)
            }
          }
          return known
        },
      }
    }),
  )
}
