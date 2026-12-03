import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { createMnemonic, isValidMnemonic, mnemonicToSeed, normalizeMnemonic } from '../src'

const mnemonic =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe('mnemonics', () => {
  it('creates valid 12 and 24 word mnemonics', () => {
    const twelveWords = createMnemonic()
    const twentyFourWords = createMnemonic(24)

    expect(twelveWords.split(' ')).toHaveLength(12)
    expect(twentyFourWords.split(' ')).toHaveLength(24)
    expect(isValidMnemonic(twelveWords)).toBe(true)
    expect(isValidMnemonic(twentyFourWords)).toBe(true)
  })

  it('normalizes case and whitespace', () => {
    const messy = `  ${mnemonic.toUpperCase().replaceAll(' ', '   ')}\n`

    expect(normalizeMnemonic(messy)).toBe(mnemonic)
    expect(isValidMnemonic(messy)).toBe(true)
  })

  it('rejects a bad checksum', async () => {
    const badChecksum = mnemonic.replace(/about$/, 'abandon')

    expect(isValidMnemonic(badChecksum)).toBe(false)
    await expect(mnemonicToSeed(badChecksum)).rejects.toThrow('Invalid mnemonic')
  })

  it.each([
    [
      mnemonic,
      'c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04',
    ],
    [
      `${'abandon '.repeat(23)}art`,
      'bda85446c68413707090a52022edd26a1c9462295029f2e60cd7c4f2bbd3097170af7a4d73245cafa9c3cca8d561a7c3de6f5d4a10be8ed2a5e608d68f92fcc8',
    ],
  ])('matches the BIP39 test vector for %s', async (phrase, seed) => {
    expect(hex.encode(await mnemonicToSeed(phrase, 'TREZOR'))).toBe(seed)
  })

  it('derives a different seed with a passphrase', async () => {
    const withoutPassphrase = hex.encode(await mnemonicToSeed(mnemonic))
    const withPassphrase = hex.encode(await mnemonicToSeed(mnemonic, 'saffron'))

    expect(withPassphrase).not.toBe(withoutPassphrase)
  })
})
