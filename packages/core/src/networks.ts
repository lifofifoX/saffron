import { NETWORK, TEST_NETWORK } from '@scure/btc-signer'
import type { BTC_NETWORK } from '@scure/btc-signer/utils.js'

// Testnet4 is here only for the address format a Ledger's test app shows on regtest.
export type NetworkName = 'mainnet' | 'testnet4' | 'regtest'

export type BitcoinNetwork = {
  name: NetworkName
  coinType: 0 | 1
  addressFormat: BTC_NETWORK
  extendedKeyVersions: ExtendedKeyVersions
}

// Version bytes of extended keys: xpub and xprv on mainnet, tpub and tprv on test networks.
// Standard accounts store xpubs on every network; miniscript keys follow the network, as
// descriptors require.
export type ExtendedKeyVersions = { private: number; public: number }

const regtestAddressFormat: BTC_NETWORK = { ...TEST_NETWORK, bech32: 'bcrt' }
const mainnetVersions: ExtendedKeyVersions = { private: 0x0488ade4, public: 0x0488b21e }
const testVersions: ExtendedKeyVersions = { private: 0x04358394, public: 0x043587cf }

export const networks = {
  mainnet: {
    name: 'mainnet',
    coinType: 0,
    addressFormat: NETWORK,
    extendedKeyVersions: mainnetVersions,
  },
  testnet4: {
    name: 'testnet4',
    coinType: 1,
    addressFormat: TEST_NETWORK,
    extendedKeyVersions: testVersions,
  },
  regtest: {
    name: 'regtest',
    coinType: 1,
    addressFormat: regtestAddressFormat,
    extendedKeyVersions: testVersions,
  },
} satisfies Record<NetworkName, BitcoinNetwork>
