import { networks } from '@saffron/core'
import type { WalletNetwork } from '../../shared/wallet-types'
import { accountStateFor, needsBackup, type WalletState } from '../state/wallet-state'
import { ownAddressesForAccount } from './address-discovery'
import { ordinalsIndexes } from './ordinals-addresses'
import { listedPaymentAddresses } from './receive'
import { matchedOwnAddresses } from './recipient-check'
import { outputTypesOf, walletAddresses, walletMatchesOutputTypes } from './wallet-addresses'

export type WalletLookup = {
  walletName: string
  ownAddress: Awaited<ReturnType<typeof ownAddressesForAccount>>
  knownAddresses: () => string[]
}

// A contact must be external, including while a local wallet still needs its backup.
// Compare lookalikes only with addresses that wallet can already show. When checking exact matches
// only (`exactAddresses`), skip wallets whose script types cannot produce any of those addresses
// (avoiding unnecessary address derivation or miniscript WASM loading).
export async function walletLookupsFor(
  state: WalletState,
  network: WalletNetwork,
  exactAddresses?: ReadonlySet<string>,
): Promise<WalletLookup[]> {
  const bitcoinNetwork = networks[network]
  const outputTypes = exactAddresses ? outputTypesOf(exactAddresses, bitcoinNetwork) : null
  if (outputTypes && outputTypes.size === 0) return []

  const eligible = state.wallets.filter(
    (wallet) =>
      ((wallet.kind !== 'ledger' && wallet.kind !== 'miniscript') || wallet.network === network) &&
      (!outputTypes || walletMatchesOutputTypes(wallet, outputTypes)),
  )
  return Promise.all(
    eligible.map(async (wallet) => {
      const addresses = await walletAddresses(wallet, bitcoinNetwork)
      const account = accountStateFor(state, wallet.id, network)
      return {
        walletName: wallet.name,
        ownAddress: await ownAddressesForAccount(
          addresses,
          account,
          exactAddresses && { addresses: exactAddresses, network: bitcoinNetwork },
        ),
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
