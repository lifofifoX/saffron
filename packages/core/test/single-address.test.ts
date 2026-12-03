import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { addressForScriptType, InvalidPrivateKeyError, networks, parsePrivateKey } from '../src'

const privateKeyHex = '0000000000000000000000000000000000000000000000000000000000000001'
const generatorPublicKey = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'

describe('private key import', () => {
  it('accepts 64 hex characters', () => {
    const imported = parsePrivateKey(` ${privateKeyHex}\n`)

    expect(hex.encode(imported.publicKey)).toBe(generatorPublicKey)
  })

  it('accepts compressed WIF keys for mainnet and test networks', () => {
    const mainnet = parsePrivateKey('KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn')
    const testnet = parsePrivateKey('cMahea7zqjxrtgAbB7LSGbcQUr1uX1ojuat9jZodMN87JcbXMTcA')

    expect(hex.encode(mainnet.publicKey)).toBe(generatorPublicKey)
    expect(hex.encode(testnet.publicKey)).toBe(generatorPublicKey)
  })

  it.each([
    ['garbage', 'not a key'],
    ['a short hex string', 'abcd'],
    ['zero', '0'.repeat(64)],
    ['a value above the curve order', 'f'.repeat(64)],
  ])('rejects %s', (_name, input) => {
    expect(() => parsePrivateKey(input)).toThrow(InvalidPrivateKeyError)
  })
})

describe('single-address script types', () => {
  const publicKey = hex.decode(generatorPublicKey)

  it.each([
    ['p2tr', 'bc1pmfr3p9j00pfxjh0zmgp99y8zftmd3s5pmedqhyptwy6lm87hf5sspknck9'],
    ['p2wpkh', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'],
    ['p2sh-p2wpkh', '3JvL6Ymt8MVWiCNHC7oWU6nLeHNJKLZGLN'],
    ['p2pkh', '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH'],
  ] as const)('derives the %s address of the generator point', (scriptType, address) => {
    expect(addressForScriptType(publicKey, scriptType, networks.mainnet)).toBe(address)
  })

  it('uses the regtest prefix on regtest', () => {
    expect(addressForScriptType(publicKey, 'p2wpkh', networks.regtest)).toMatch(/^bcrt1q/)
  })
})
