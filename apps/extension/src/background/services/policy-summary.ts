import type { WalletAnalysis } from '@saffron/miniscript'
import { describeWalletPolicy, type ScriptContext, spendConditionsOf } from '@saffron/ui'
import type { MiniscriptPolicySummary } from '../../shared/wallet-types'
import type { MiniscriptWalletRecord } from '../state/wallet-state'
import { cosignedPaths, soloPathIndexes } from './spend-paths'

export function scriptContextOf(analysis: WalletAnalysis): ScriptContext {
  return analysis.outputType === 'p2tr' ? 'tr' : 'wsh'
}

// A miniscript wallet's policy in a line, read from the side of the seed it was added under, as
// the wallet's details show it.
export function policySummaryOf(
  record: MiniscriptWalletRecord,
  analysis: WalletAnalysis,
): MiniscriptPolicySummary {
  const soloPaths = soloPathIndexes(record, analysis)
  const cosigns = cosignedPaths(record, analysis).length > 0

  return {
    summary: describeWalletPolicy({
      context: scriptContextOf(analysis),
      paths: analysis.paths.map(spendConditionsOf),
      heldKeys: record.localKeys,
      soloPaths,
      cosigns,
    }),
    canSpendAlone: soloPaths.length > 0,
    cosigns,
  }
}
