import { mnemonicToSeedSync } from '@scure/bip39'
import { describe, expect, it } from 'vitest'
import {
  keyExpressionAt,
  masterFingerprint,
  miniscriptAccountOf,
  miniscriptAccountPath,
  networks,
} from '../src'

const seed = mnemonicToSeedSync(
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
)

describe('miniscript keys', () => {
  it('uses BIP87 accounts with the network coin type', () => {
    expect(miniscriptAccountPath(networks.mainnet, 0)).toBe("m/87'/0'/0'")
    expect(miniscriptAccountPath(networks.regtest, 3)).toBe("m/87'/1'/3'")
    expect(() => miniscriptAccountPath(networks.regtest, -1)).toThrow()
  })

  it('reads the account back only from a BIP87 path on the same network', () => {
    expect(miniscriptAccountOf("m/87'/1'/3'", networks.regtest)).toBe(3)
    expect(miniscriptAccountOf("m/87'/0'/3'", networks.regtest)).toBeNull()
    expect(miniscriptAccountOf("m/48'/1'/0'/2'", networks.regtest)).toBeNull()
  })

  it('writes key information with the master fingerprint and the network versions', () => {
    expect(masterFingerprint(seed)).toBe('73c5da0a')
    expect(keyExpressionAt(seed, "m/87'/0'/0'", networks.mainnet)).toMatch(
      /^\[73c5da0a\/87'\/0'\/0'\]xpub/,
    )
    expect(keyExpressionAt(seed, "m/87'/1'/0'", networks.regtest)).toMatch(
      /^\[73c5da0a\/87'\/1'\/0'\]tpub/,
    )
  })
})
