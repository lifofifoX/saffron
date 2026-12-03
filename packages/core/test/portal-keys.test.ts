import { hex } from '@scure/base'
import { mnemonicToSeedSync } from '@scure/bip39'
import { describe, expect, it } from 'vitest'
import { portalKeys } from '../src'

const seed = mnemonicToSeedSync(
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
)
const otherSeed = mnemonicToSeedSync(
  'legal winner thank year wave sausage worth useful legal winner thank yellow',
)

function account(keysSeed: Uint8Array, origin: string): string {
  return hex.encode(portalKeys(keysSeed, origin).publicKey)
}

describe('portalKeys', () => {
  it('gives a seed the same keys for an origin every time', () => {
    const first = portalKeys(seed, 'https://portal.saffron.money')
    const again = portalKeys(seed, 'https://portal.saffron.money')

    expect(first.publicKey).toEqual(again.publicKey)
    expect(first.listKey).toEqual(again.listKey)
    expect(first.publicKey).toHaveLength(32)
    expect(first.listKey).not.toEqual(first.privateKey)
  })

  it('gives each origin and each seed keys of its own', () => {
    const portal = account(seed, 'https://portal.saffron.money')

    expect(account(seed, 'https://other.example')).not.toBe(portal)
    expect(account(seed, 'http://127.0.0.1:5174')).not.toBe(portal)
    expect(account(otherSeed, 'https://portal.saffron.money')).not.toBe(portal)
  })

  it('refuses anything but an origin', () => {
    expect(() => portalKeys(seed, 'https://portal.saffron.money/')).toThrow()
    expect(() => portalKeys(seed, 'portal.saffron.money')).toThrow()
  })
})
