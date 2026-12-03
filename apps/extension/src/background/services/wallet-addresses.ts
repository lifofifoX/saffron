import {
  type AddressChain,
  type AddressRole,
  addressForScriptType,
  type BitcoinNetwork,
  type DerivedAddress,
  firstOrdinalsOnly,
  type OwnAddress,
  ordinalsAddress,
  ownAddressLookup,
  paymentAddress,
  type Spend,
  type StandardAccount,
  type UsedIndexes,
  type WalletLayout,
} from '@saffron/core'
import { hex } from '@scure/base'
import {
  type AccountKeys,
  otherNetworkMessage,
  type PrivateKeyWalletRecord,
  type WalletRecord,
} from '../state/wallet-state'
import { miniscriptAddresses } from './miniscript-addresses'

export type WalletAddress = {
  address: string
  role: AddressRole
  spend: Spend
}

export type WalletAddresses = {
  layout: WalletLayout
  // Whether the ordinals lane has addresses after its first: a seed's and a Ledger's do.
  ordinalsChain: boolean
  ordinals: (index: number) => WalletAddress
  payment: (chain: AddressChain, index: number) => WalletAddress
}

const derivedAddresses = new Map<string, WalletAddress>()

export async function walletAddresses(
  record: WalletRecord,
  network: BitcoinNetwork,
): Promise<WalletAddresses> {
  switch (record.kind) {
    case 'private-key': {
      const address = singleAddress(record, network)

      return {
        layout: 'single-address',
        ordinalsChain: false,
        ordinals: firstOrdinalsOnly(address),
        payment: () => address,
      }
    }
    case 'mnemonic':
      return standardAddresses(record.id, record.accounts[network.coinType], network)
    case 'ledger':
      if (record.network !== network.name) throw new Error(otherNetworkMessage)

      return standardAddresses(record.id, record.accounts, network)
    case 'miniscript':
      return miniscriptAddresses(record, network)
  }
}

// The addresses of a wallet whose ordinals lane is a chain, a seed's or a Ledger's, read at once
// and without the engine a miniscript wallet's need. Null of any other wallet, and of a Ledger on
// another network.
export function chainAddresses(
  record: WalletRecord,
  network: BitcoinNetwork,
): WalletAddresses | null {
  if (record.kind === 'mnemonic') {
    return standardAddresses(record.id, record.accounts[network.coinType], network)
  }
  if (record.kind === 'ledger' && record.network === network.name) {
    return standardAddresses(record.id, record.accounts, network)
  }

  return null
}

// The addresses a wallet knows as its own. A single-address wallet's one address holds its
// inscriptions too, so it reads as the ordinals address.
export function ownAddressesOf({
  addresses,
  used,
}: {
  addresses: WalletAddresses
  used: UsedIndexes
}): (address: string) => OwnAddress | null {
  if (addresses.layout === 'single-address') {
    const single: OwnAddress = { role: 'ordinals', index: 0, used: true }

    return (address) => (address === addresses.ordinals(0).address ? single : null)
  }

  return ownAddressLookup(
    {
      ordinalsChain: addresses.ordinalsChain,
      ordinals: (index) => addresses.ordinals(index).address,
      payment: (chain, index) => addresses.payment(chain, index).address,
    },
    used,
  )
}

// A private-key wallet has one key, so one address holds both bitcoin and inscriptions.
export function walletLayout(record: WalletRecord): WalletLayout {
  return record.kind === 'private-key' ? 'single-address' : 'lanes'
}

function standardAddresses(
  walletId: string,
  keys: AccountKeys,
  network: BitcoinNetwork,
): WalletAddresses {
  const account: StandardAccount = { network, ...keys }

  return {
    layout: 'lanes',
    ordinalsChain: true,
    ordinals: (index) =>
      memoized(`${walletId}:${network.name}:ordinals:${index}`, () =>
        toWalletAddress(ordinalsAddress(account, index), 'ordinals'),
      ),
    payment: (chain, index) =>
      memoized(`${walletId}:${network.name}:${chain}:${index}`, () =>
        toWalletAddress(paymentAddress(account, chain, index), chain),
      ),
  }
}

export function singleAddress(
  { publicKey, scriptType }: PrivateKeyWalletRecord,
  network: BitcoinNetwork,
): WalletAddress {
  return memoized(`single:${network.name}:${scriptType}:${publicKey}`, () => ({
    address: addressForScriptType(hex.decode(publicKey), scriptType, network),
    role: 'single',
    spend: { kind: 'key', scriptType, publicKey, path: null },
  }))
}

function toWalletAddress(derived: DerivedAddress, role: AddressRole): WalletAddress {
  return {
    address: derived.address,
    role,
    spend: {
      kind: 'key',
      scriptType: derived.scriptType,
      publicKey: hex.encode(derived.publicKey),
      path: derived.path,
    },
  }
}

function memoized(key: string, derive: () => WalletAddress): WalletAddress {
  const existing = derivedAddresses.get(key)

  if (existing) return existing

  const derived = derive()

  derivedAddresses.set(key, derived)

  return derived
}
