import type { ChainTip, ProtectionContext, WalletUtxo } from '@saffron/core'
import { coinOpenings, dueCoins, type Opening, refreshPathIndexes } from '@saffron/miniscript'
import type { RefreshNotice } from '../../shared/wallet-types'
import type { WalletRecord } from '../state/wallet-state'
import { analyzeDescriptor } from './miniscript-analysis'
import { soloPathIndexes } from './spend-paths'

export type Openings = { openings: (Opening | null)[]; refresh: RefreshNotice | null }

// When another spend path can move each coin, and what Home says about those it can move within the
// notice. Refreshing sends the coins back to the wallet, which starts their relative locks
// again.
export async function readOpenings(
  record: WalletRecord,
  utxos: WalletUtxo[],
  context: ProtectionContext,
  tip: ChainTip,
): Promise<Openings> {
  if (record.kind !== 'miniscript') return { openings: utxos.map(() => null), refresh: null }

  const analysis = await analyzeDescriptor(record.descriptor, record.network)
  const openings = coinOpenings(analysis, utxos, tip)
  const due = dueCoins(utxos, openings, context)

  if (!due) return { openings, refresh: null }

  const refreshPaths = refreshPathIndexes(analysis, tip)
  const solo = soloPathIndexes(record, analysis)

  return {
    openings,
    refresh: {
      ...due,
      value: due.value.toString(),
      pathIndex: refreshPaths.find((index) => solo.includes(index)) ?? null,
      holdsRefreshKey: refreshPaths.some((index) =>
        analysis.paths[index]?.signers.some((group) =>
          group.keys.some((position) => record.localKeys.includes(position)),
        ),
      ),
    },
  }
}
