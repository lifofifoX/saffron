import {
  carriesInscriptions,
  InsufficientFundsError,
  type TransactionPlan,
  type WalletUtxo,
} from '@saffron/core'

// Coins carrying inscriptions are spent only when nothing else covers the send.
export function preferCleanCoins(
  spendable: WalletUtxo[],
  build: (candidates: WalletUtxo[]) => TransactionPlan,
): TransactionPlan {
  const clean = spendable.filter((utxo) => !carriesInscriptions(utxo))

  if (clean.length === spendable.length) return build(spendable)

  try {
    return build(clean)
  } catch (error) {
    if (!(error instanceof InsufficientFundsError)) throw error
  }

  return build(spendable)
}
