import { generateMnemonic, mnemonicToSeedWebcrypto, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'

export const mnemonicWordCounts = [12, 24] as const

export type MnemonicWordCount = (typeof mnemonicWordCounts)[number]

const entropyBitsByWordCount: Record<MnemonicWordCount, number> = { 12: 128, 24: 256 }

export function createMnemonic(wordCount: MnemonicWordCount = 12): string {
  return generateMnemonic(wordlist, entropyBitsByWordCount[wordCount])
}

export function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.trim().toLowerCase().split(/\s+/).join(' ')
}

export function isValidMnemonic(mnemonic: string): boolean {
  return validateMnemonic(normalizeMnemonic(mnemonic), wordlist)
}

export async function mnemonicToSeed(mnemonic: string, passphrase = ''): Promise<Uint8Array> {
  if (!isValidMnemonic(mnemonic)) throw new Error('Invalid mnemonic')

  return mnemonicToSeedWebcrypto(normalizeMnemonic(mnemonic), passphrase)
}
