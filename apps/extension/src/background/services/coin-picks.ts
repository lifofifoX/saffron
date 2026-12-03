import {
  AssetAtRiskError,
  assertSatFlow,
  carriesInscriptions,
  isPending,
  outpointOf,
  type PlannedOutput,
  type SpendProblem,
  spendProblem,
  type TransactionPlan,
  type WalletUtxo,
} from '@saffron/core'
import { shortOutpoint } from '../../shared/outpoint'
import type { CoinPicks } from '../../shared/wallet-types'
import { currentCoins, type PathChoice } from './spend-paths'
import type { SyncResult } from './sync'

export const noPicksMessage = 'Pick at least one coin.'
export const pickedCoinGoneMessage =
  'A coin you picked was spent or left this wallet. Pick the coins again.'
export const pickedInscriptionAtRiskMessage =
  'A protected coin you picked carries an inscription this send would split or pay as fee. Leave that coin out.'

const problemMessages: Record<SpendProblem, string> = {
  protected: 'is protected now. Pick it again to confirm spending it.',
  timelocked: "can't be spent along this path yet.",
  dust: 'is too small to spend.',
  'below-fee': 'is worth less than the fee to spend it at this rate.',
  pending: "isn't confirmed and indexed by ord now. Pick it again to confirm spending it.",
}

export type PickedCoins = { coins: WalletUtxo[]; lockedOutpoints: ReadonlySet<string> }

// The coins a send spends, exactly as picked. Each passes the spend gate, with picked dust and
// below-fee coins, plus the protected and pending ones the user confirmed, let through.
export async function pickedCoins(
  sync: SyncResult,
  feeRate: number,
  choice: PathChoice | null,
  picks: CoinPicks,
): Promise<PickedCoins> {
  const outpoints = new Set(picks.outpoints)

  if (outpoints.size === 0) throw new Error(noPicksMessage)

  const { utxos, context } = await currentCoins(sync, choice)
  const pickContext = {
    ...context,
    pickedOutpoints: outpoints,
    confirmedOutpoints: new Set(picks.confirmed),
    confirmedPendingOutpoints: new Set(picks.confirmedPending),
  }
  const picked = utxos.filter((utxo) => outpoints.has(outpointOf(utxo)))

  if (picked.length !== outpoints.size) throw new Error(pickedCoinGoneMessage)

  for (const utxo of picked) {
    const problem = spendProblem(utxo, pickContext, feeRate)

    if (!problem) continue

    throw new Error(`The coin ${shortOutpoint(outpointOf(utxo))} ${problemMessages[problem]}`)
  }

  // SATS leave inputs first in, first out, and the last input's tail pays the fee, so coins
  // carrying inscriptions go first, then pending ones, which may carry some nobody knows of yet.
  const carriers = picked.filter(carriesInscriptions)
  const rest = picked.filter((utxo) => !carriesInscriptions(utxo))

  return {
    coins: [...carriers, ...rest.filter(isPending), ...rest.filter((utxo) => !isPending(utxo))],
    lockedOutpoints: context.lockedOutpoints,
  }
}

// The sat-flow check refuses to burn or split an inscription on a protected coin, one the user
// locked included; a picked one says so in plain words.
export function buildFromPicks(
  build: () => TransactionPlan,
  lockedOutpoints: ReadonlySet<string>,
): TransactionPlan {
  return sayingPickedRisk(() => {
    const plan = build()

    assertSatFlow(plan.inputs, plan.outputs, lockedOutpoints)

    return plan
  })
}

// The same check before a plan exists, for the amount Send shows for Max.
export function assertPickedFlow(
  inputs: WalletUtxo[],
  outputs: PlannedOutput[],
  lockedOutpoints: ReadonlySet<string>,
): void {
  sayingPickedRisk(() => assertSatFlow(inputs, outputs, lockedOutpoints))
}

function sayingPickedRisk<Result>(check: () => Result): Result {
  try {
    return check()
  } catch (error) {
    if (error instanceof AssetAtRiskError) throw new Error(pickedInscriptionAtRiskMessage)

    throw error
  }
}
