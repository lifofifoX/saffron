import { mnemonicToSeed } from '@saffron/core'
import { loadWalletSecret } from '../state/state-store'
import type { WalletSecret } from '../state/wallet-state'

export const walletSecretMismatchMessage = 'This wallet key does not match its record'

export async function requireMnemonicSecret(
  walletId: string,
): Promise<Extract<WalletSecret, { kind: 'mnemonic' }>> {
  const secret = await loadWalletSecret(walletId)

  if (secret.kind !== 'mnemonic') throw new Error(walletSecretMismatchMessage)

  return secret
}

// A recovery phrase wallet's seed for one synchronous use, wiped after.
export async function withSeed<Result>(
  walletId: string,
  use: (seed: Uint8Array) => Result,
): Promise<Result> {
  const secret = await requireMnemonicSecret(walletId)
  const seed = await mnemonicToSeed(secret.mnemonic, secret.passphrase)

  try {
    return use(seed)
  } finally {
    seed.fill(0)
  }
}
