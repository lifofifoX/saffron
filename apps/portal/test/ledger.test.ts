import { networks, parseAddress } from '@saffron/core'
import type { LedgerSession } from '@saffron/ledger'
import { deriveScripts } from '@saffron/miniscript'
import { hex } from '@scure/base'
import { Address, OutScript, TEST_NETWORK } from '@scure/btc-signer'
import { beforeAll, describe, expect, it } from 'vitest'
import { ledgerWalletName } from '../src/ledger/ledger-names'
import { type RegisteredWallet, showAddressZero } from '../src/ledger/ledger-wallet'
import { loadEngine } from './engine'
import { accountKey, network, testWallet } from './wallet-fixtures'

beforeAll(() => {
  loadEngine()
})

describe('Ledger wallet names', () => {
  it('fits a wallet name to what the device shows', () => {
    expect(ledgerWalletName('  Família   vault ✓ ')).toBe('Familia vault')
    expect(ledgerWalletName('✓✓')).toBe('Saffron wallet')
    expect(ledgerWalletName('x'.repeat(80))).toHaveLength(64)
  })
})

describe('address 0 on the Ledger', () => {
  // On regtest the Bitcoin Test app writes testnet addresses, so the check compares scripts.
  it('matches by script, and stops on any other address', async () => {
    const wallet = testWallet('thresh(2,pk(@0),pk(@1),pk(@2))', [0, 1, 2].map(accountKey), 'tr')
    const [zero, one] = deriveScripts({
      descriptor: wallet.analysis.descriptor,
      network,
      chain: 'receive',
      indexes: [0, 1],
    })
    const asTestnet = (script: string) =>
      Address(TEST_NETWORK).encode(OutScript.decode(hex.decode(script)))
    const showing = (address: string) =>
      ({
        client: { getWalletAddress: async () => address },
        network,
      }) as unknown as LedgerSession
    const registered = {} as RegisteredWallet
    const ownAddress = zero?.address as string

    expect(asTestnet(zero?.scriptPubKey as string)).toMatch(/^tb1/)
    expect(hex.encode(parseAddress(ownAddress, networks.regtest).scriptPubKey)).toBe(
      zero?.scriptPubKey,
    )
    await expect(
      showAddressZero(showing(asTestnet(zero?.scriptPubKey as string)), registered, ownAddress),
    ).resolves.toBeUndefined()
    await expect(
      showAddressZero(showing(asTestnet(one?.scriptPubKey as string)), registered, ownAddress),
    ).rejects.toThrow(/Don't use this wallet/)
  })
})
