import { networks, withKeyVersions } from '@saffron/core'
import type { LedgerAccountKeys } from '@saffron/ledger'
import type { WalletNetwork } from '../../shared/wallet-types'
import type { AccountKeys, LedgerWalletRecord } from '../state/wallet-state'

// Saffron keeps a standard wallet's account keys as xpub on every network, while the Bitcoin Test
// app writes them as tpub. The conversion happens here, so the popup needs no key library.
export function storedAccountKeys(keys: LedgerAccountKeys, network: WalletNetwork): AccountKeys {
  const fromDevice = (key: string) =>
    withKeyVersions(
      key,
      networks[network].extendedKeyVersions,
      networks.mainnet.extendedKeyVersions,
    )

  return {
    ordinalsExtendedPublicKey: fromDevice(keys.ordinalsExtendedPublicKey),
    paymentExtendedPublicKey: fromDevice(keys.paymentExtendedPublicKey),
  }
}

export function deviceAccountKeys(record: LedgerWalletRecord): LedgerAccountKeys {
  const toDevice = (key: string) =>
    withKeyVersions(
      key,
      networks.mainnet.extendedKeyVersions,
      networks[record.network].extendedKeyVersions,
    )

  return {
    fingerprint: record.fingerprint,
    ordinalsExtendedPublicKey: toDevice(record.accounts.ordinalsExtendedPublicKey),
    paymentExtendedPublicKey: toDevice(record.accounts.paymentExtendedPublicKey),
  }
}
