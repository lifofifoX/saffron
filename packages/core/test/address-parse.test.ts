import { bech32m, hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import {
  addressOfScript,
  addressOrNull,
  InvalidAddressError,
  networks,
  parseAddress,
  segwitAddress,
} from '../src'
import { keys, network } from './wallet-fixtures'

describe('parseAddress', () => {
  it.each([
    { name: 'p2tr', address: keys.ordinals.address, outputType: 'p2tr' },
    { name: 'p2wpkh', address: keys.receive.address, outputType: 'p2wpkh' },
    { name: 'p2sh', address: keys.nested.address, outputType: 'p2sh' },
    { name: 'p2pkh', address: keys.legacy.address, outputType: 'p2pkh' },
  ])('parses a regtest $name address', ({ address, outputType }) => {
    const parsed = parseAddress(address, network)

    expect(parsed.outputType).toBe(outputType)
    expect(parsed.address).toBe(address)
  })

  it('returns the scriptPubKey for the address', () => {
    expect(hex.encode(parseAddress(keys.receive.address, network).scriptPubKey)).toBe(
      keys.receive.scriptPubKey,
    )
  })

  it('parses mainnet p2wsh addresses', () => {
    const parsed = parseAddress(
      'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3',
      networks.mainnet,
    )

    expect(parsed.outputType).toBe('p2wsh')
    expect(parsed.scriptPubKey).toHaveLength(34)
  })

  it('trims whitespace and lowercases uppercase bech32', () => {
    const parsed = parseAddress(`  ${keys.receive.address.toUpperCase()}\n`, network)

    expect(parsed.address).toBe(keys.receive.address)
  })

  it.each([
    { name: 'garbage', address: 'not an address' },
    { name: 'empty', address: '   ' },
    { name: 'bad checksum', address: `${keys.receive.address.slice(0, -1)}q` },
    { name: 'mainnet on regtest', address: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu' },
    {
      name: 'testnet bech32 on regtest',
      address: segwitAddress(hex.decode(keys.receive.publicKey), networks.testnet4),
    },
    {
      name: 'a Taproot key that is no point on the curve',
      address: bech32m.encode('bcrt', [1, ...bech32m.toWords(new Uint8Array(32))]),
    },
  ])('rejects $name', ({ address }) => {
    expect(() => parseAddress(address, network)).toThrow(InvalidAddressError)
  })

  it('rejects regtest addresses on mainnet', () => {
    expect(() => parseAddress(keys.ordinals.address, networks.mainnet)).toThrow(InvalidAddressError)
    expect(() => parseAddress(keys.legacy.address, networks.mainnet)).toThrow(InvalidAddressError)
  })

  it('rejects pay-to-anchor outputs', () => {
    expect(() => parseAddress('bc1pfeessrawgf', networks.mainnet)).toThrow(InvalidAddressError)
  })
})

describe('addressOrNull', () => {
  it('parses an address, and answers null for text that is none of the network', () => {
    expect(addressOrNull(` ${keys.receive.address} `, network)).toEqual(
      parseAddress(keys.receive.address, network),
    )
    expect(addressOrNull('', network)).toBeNull()
    expect(addressOrNull(keys.receive.address.slice(0, 12), network)).toBeNull()
    expect(addressOrNull(keys.receive.address, networks.mainnet)).toBeNull()
  })
})

describe('addressOfScript', () => {
  // A P2WSH script and its address, for the one type the wallet's own keys don't write.
  const witnessScript = parseAddress(
    'bcrt1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qzf4jry',
    network,
  )
  // push: where the script pushes its hash or key
  const scripts = [
    { name: 'p2tr', script: keys.ordinals.scriptPubKey, address: keys.ordinals.address, push: 1 },
    { name: 'p2wpkh', script: keys.receive.scriptPubKey, address: keys.receive.address, push: 1 },
    {
      name: 'p2wsh',
      script: hex.encode(witnessScript.scriptPubKey),
      address: witnessScript.address,
      push: 1,
    },
    { name: 'p2sh', script: keys.nested.scriptPubKey, address: keys.nested.address, push: 1 },
    { name: 'p2pkh', script: keys.legacy.scriptPubKey, address: keys.legacy.address, push: 2 },
  ]

  it.each(scripts)('reads the address a $name script pays', ({ script, address }) => {
    expect(addressOfScript(hex.decode(script), network)).toBe(address)
  })

  // The same bytes pushed with OP_PUSHDATA1, 2 or 4. btc-signer decodes each like the plain push,
  // but none is the script the address pays, and anyone can spend the witness programs written so.
  it.each(scripts)(
    'reads no address from a $name script that pushes another way',
    ({ script, push }) => {
      const bytes = hex.decode(script)
      const before = bytes.slice(0, push)
      const [length = 0, ...pushed] = bytes.slice(push)
      const spellings = [
        [0x4c, length],
        [0x4d, length, 0],
        [0x4e, length, 0, 0, 0],
      ]

      for (const spelling of spellings) {
        expect(
          addressOfScript(Uint8Array.from([...before, ...spelling, ...pushed]), network),
        ).toBeNull()
      }
    },
  )
})
