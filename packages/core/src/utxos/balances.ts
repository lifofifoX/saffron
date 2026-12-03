import { sumValues } from '../transactions/amounts'
import { isDust, isPending, isProtected, type ProtectionContext } from './protection'
import type { WalletUtxo } from './types'

export type CoinBalances = { total: bigint; available: bigint; pending: bigint; protected: bigint }

// Unprotected dust counts toward the total only, since sends never select it.
export function balancesOf(utxos: readonly WalletUtxo[], context: ProtectionContext): CoinBalances {
  let available = 0n
  let pending = 0n
  let protectedValue = 0n

  for (const utxo of utxos) {
    if (isProtected(utxo, context)) protectedValue += utxo.value
    else if (isDust(utxo)) continue
    else if (isPending(utxo)) pending += utxo.value
    else available += utxo.value
  }

  return { total: sumValues(utxos), available, pending, protected: protectedValue }
}
