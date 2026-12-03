import {
  isDust,
  isPending,
  isProtected,
  isSpendable,
  isUnlocked,
  minimumFeeRate,
  sumValues,
  virtualSizeOf,
} from '@saffron/core'
import { type SpendPath, shownKeyNames, type WalletAnalysis } from '@saffron/miniscript'
import { describeOtherSigners, spendConditionsOf } from '@saffron/ui'
import { maximumSyncAgeMilliseconds } from '../../shared/sync-age'
import type { PathAmounts, SpendChoices } from '../../shared/wallet-types'
import { analyzeDescriptor } from './miniscript-analysis'
import { portalDestinationOf } from './portal-handoffs'
import {
  type CurrentCoins,
  coinOnPath,
  cosignedPaths,
  currentCoins,
  type PathChoice,
  soloPathIndexes,
  summarizePath,
} from './spend-paths'
import { recentSyncResult, syncedWallet } from './sync'
import { walletKeyNames } from './wallet-key-names'

// What each path the seed signs can spend now, and what waits for its timelock: the paths it
// completes alone, and the ones it needs cosigners for. A screen that lists only the first says
// so, and learns just whether there are others: nobody is named and nothing is added up for them.
export async function spendOptions(listsCosigned = true): Promise<SpendChoices | null> {
  const sync = await recentSyncResult(maximumSyncAgeMilliseconds)
  const record = await syncedWallet(sync)

  if (record.kind !== 'miniscript') return null

  const analysis = await analyzeDescriptor(record.descriptor, record.network)
  const coins = await currentCoins(sync, null)

  const options = soloPathIndexes(record, analysis).map((pathIndex) => {
    const path = pathAt(analysis, pathIndex)

    return {
      ...summarizePath(path),
      pathIndex,
      inputSize: virtualSizeOf(path.inputWeight),
      ...pathAmounts(coins, { pathIndex, path }),
    }
  })

  const signedWithOthers = cosignedPaths(record, analysis)
  const cosigns = signedWithOthers.length > 0

  if (!cosigns || !listsCosigned) return { options, cosigned: [], cosigns }

  // Naming the keys reads every seed Saffron holds, so only a wallet with cosigners to name does,
  // for a screen that shows them.
  const names = shownKeyNames(analysis, await walletKeyNames(record, analysis))
  const portal = await portalDestinationOf(record)
  const cosigned = signedWithOthers.map((signers) => {
    const { pathIndex } = signers
    const path = pathAt(analysis, pathIndex)
    const others = describeOtherSigners(
      spendConditionsOf(path),
      record.localKeys,
      (position) => names[position] ?? '',
    )

    return {
      ...signers,
      cosigners: others ?? '',
      portal,
      ...pathAmounts(coins, { pathIndex, path }),
    }
  })

  return { options, cosigned, cosigns }
}

function pathAt(analysis: WalletAnalysis, pathIndex: number): SpendPath {
  const path = analysis.paths[pathIndex]

  if (!path) throw new Error(`No spend path ${pathIndex}`)

  return path
}

// One read of the wallet's coins serves every path, which changes only how each coin is spent.
function pathAmounts(coins: CurrentCoins, choice: PathChoice): PathAmounts {
  const { context } = coins
  const utxos = coins.utxos.map((utxo) => coinOnPath(utxo, choice))
  const ready = utxos.filter((utxo) => isSpendable(utxo, context, minimumFeeRate))
  const waiting = utxos.filter(
    (utxo) =>
      !isProtected(utxo, context) &&
      !isPending(utxo) &&
      !isDust(utxo) &&
      !isUnlocked(utxo, context),
  )

  return { ready: sumValues(ready).toString(), waiting: sumValues(waiting).toString() }
}
