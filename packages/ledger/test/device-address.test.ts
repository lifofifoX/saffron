import { addressForScriptType, networks, parsePrivateKey } from '@saffron/core'
import { describe, expect, it } from 'vitest'
import { showsSameScript } from '../src'

const { publicKey } = parsePrivateKey('11'.repeat(32))
const other = parsePrivateKey('22'.repeat(32)).publicKey

describe('showsSameScript', () => {
  it('matches a testnet address from the test app with the regtest one paying the same script', () => {
    for (const scriptType of ['p2tr', 'p2wpkh'] as const) {
      expect(
        showsSameScript(
          addressForScriptType(publicKey, scriptType, networks.testnet4),
          addressForScriptType(publicKey, scriptType, networks.regtest),
          'regtest',
        ),
      ).toBe(true)
    }
  })

  it('refuses another key, another script type, and an address for another network', () => {
    const own = addressForScriptType(publicKey, 'p2tr', networks.regtest)

    expect(
      showsSameScript(addressForScriptType(other, 'p2tr', networks.testnet4), own, 'regtest'),
    ).toBe(false)
    expect(
      showsSameScript(addressForScriptType(publicKey, 'p2wpkh', networks.testnet4), own, 'regtest'),
    ).toBe(false)
    expect(
      showsSameScript(addressForScriptType(publicKey, 'p2tr', networks.mainnet), own, 'regtest'),
    ).toBe(false)
    expect(showsSameScript(own, own, 'regtest')).toBe(false)
  })
})
