import { hex } from '@scure/base'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  createStandardAccount,
  mnemonicToSeed,
  networks,
  ordinalsAddress,
  paymentAddress,
  type StandardAccount,
} from '../src'

const mnemonic =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe('standard account on mainnet', () => {
  let account: StandardAccount

  beforeAll(async () => {
    account = createStandardAccount(await mnemonicToSeed(mnemonic), networks.mainnet)
  })

  it('matches the BIP86 account extended public key', () => {
    expect(account.ordinalsExtendedPublicKey).toBe(
      'xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ',
    )
  })

  // BIP86's test vectors: the account's first and second receiving addresses.
  it.each([
    {
      index: 0,
      path: "m/86'/0'/0'/0/0",
      internalKey: 'cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115',
      address: 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
    },
    {
      index: 1,
      path: "m/86'/0'/0'/0/1",
      internalKey: '83dfe85a3151d2517290da461fe2815591ef69f2b18a2ce63f01697a8b313145',
      address: 'bc1p4qhjn9zdvkux4e44uhx8tc55attvtyu358kutcqkudyccelu0was9fqzwh',
    },
  ])(
    'derives the BIP86 receive address $path as an ordinals address',
    ({ index, path, internalKey, address }) => {
      const ordinals = ordinalsAddress(account, index)

      expect(ordinals.path).toBe(path)
      expect(hex.encode(ordinals.publicKey.subarray(1))).toBe(internalKey)
      expect(ordinals.address).toBe(address)
      expect(ordinals.scriptType).toBe('p2tr')
    },
  )

  it.each([
    {
      chain: 'receive' as const,
      index: 0,
      path: "m/84'/0'/0'/0/0",
      publicKey: '0330d54fd0dd420a6e5f8d3624f5f3482cae350f79d5f0753bf5beef9c2d91af3c',
      address: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
    },
    {
      chain: 'receive' as const,
      index: 1,
      path: "m/84'/0'/0'/0/1",
      publicKey: '03e775fd51f0dfb8cd865d9ff1cca2a158cf651fe997fdc9fee9c1d3b5e995ea77',
      address: 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g',
    },
    {
      chain: 'change' as const,
      index: 0,
      path: "m/84'/0'/0'/1/0",
      publicKey: '03025324888e429ab8e3dbaf1f7802648b9cd01e9b418485c5fa4c1b9b5700e1a6',
      address: 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el',
    },
  ])('derives BIP84 payment address $path', ({ chain, index, path, publicKey, address }) => {
    const payment = paymentAddress(account, chain, index)

    expect(payment.path).toBe(path)
    expect(hex.encode(payment.publicKey)).toBe(publicKey)
    expect(payment.address).toBe(address)
    expect(payment.scriptType).toBe('p2wpkh')
  })

  it('rejects invalid address indexes', () => {
    expect(() => paymentAddress(account, 'receive', -1)).toThrow('Invalid address index')
    expect(() => paymentAddress(account, 'receive', 2 ** 31)).toThrow('Invalid address index')
    expect(() => paymentAddress(account, 'receive', 1.5)).toThrow('Invalid address index')
    expect(() => ordinalsAddress(account, -1)).toThrow('Invalid address index')
    expect(() => ordinalsAddress(account, 2 ** 31)).toThrow('Invalid address index')
  })
})

describe('standard account on test networks', () => {
  it('uses coin type 1 and the regtest address prefix', async () => {
    const account = createStandardAccount(await mnemonicToSeed(mnemonic), networks.regtest)

    expect(ordinalsAddress(account, 0).path).toBe("m/86'/1'/0'/0/0")
    expect(ordinalsAddress(account, 0).address).toMatch(/^bcrt1p/)
    expect(ordinalsAddress(account, 2).path).toBe("m/86'/1'/0'/0/2")
    expect(paymentAddress(account, 'receive', 0).path).toBe("m/84'/1'/0'/0/0")
    expect(paymentAddress(account, 'receive', 0).address).toMatch(/^bcrt1q/)
  })

  it('uses the tb prefix on testnet4', async () => {
    const account = createStandardAccount(await mnemonicToSeed(mnemonic), networks.testnet4)

    expect(ordinalsAddress(account, 0).address).toMatch(/^tb1p/)
    expect(paymentAddress(account, 'change', 3).address).toMatch(/^tb1q/)
  })
})
