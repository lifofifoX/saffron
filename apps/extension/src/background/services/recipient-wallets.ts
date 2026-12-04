import { networks } from '@saffron/core'
import type { WalletNetwork } from '../../shared/wallet-types'
import { accountStateFor, needsBackup, type WalletState } from '../state/wallet-state'
import { ownAddressesForAccount } from './address-discovery'
import { ordinalsIndexes } from './ordinals-addresses'
import { listedPaymentAddresses } from './receive'
import { matchedOwnAddresses } from './recipient-check'
import { walletAddresses } from './wallet-addresses'

export type WalletLookup = {
  walletName: string
  ownAddress: ReturnType<typeof ownAddressesForAccount>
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
      return {
        walletName: wallet.name,
        ownAddress: ownAddressesForAccount(addresses, account),
        knownAddresses() {
          if (needsBackup(wallet)) return []
          const listedOrdinals = addresses.ordinalsChain ? ordinalsIndexes(account) : [0]
          const known = matchedOwnAddresses({ addresses, account, listedOrdinals })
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
