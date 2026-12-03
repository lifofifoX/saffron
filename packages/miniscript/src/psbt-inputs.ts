import type { WalletUtxo } from '@saffron/core'
import type { PsbtInput } from './types'

// Where each input's coin sits in the wallet, as the engine derives it.
export function psbtInputsOf(coins: readonly WalletUtxo[], walletId: string): PsbtInput[] {
  return coins.map(({ spend }, inputIndex) => {
    if (spend.kind !== 'script' || spend.walletId !== walletId) {
      throw new Error(`Input ${inputIndex} is not this wallet's coin`)
    }

    return { inputIndex, chain: spend.chain, index: spend.index }
  })
}
