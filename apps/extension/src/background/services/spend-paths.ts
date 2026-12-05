import {
  absoluteLockReached,
  type ChainTip,
  chainTipOf,
  isSpendable,
  outpointOf,
  type SpendContext,
  type WalletUtxo,
} from '@saffron/core'
import {
  checkSecrets,
  type SpendPath,
  scriptPathOf,
  type WalletAnalysis,
} from '@saffron/miniscript'
import { spendConditionsOf } from '@saffron/ui'
import type {
  CosignedSigners,
  SoloKey,
  SoloPath,
  SpendPathSummary,
  WalletNetwork,
} from '../../shared/wallet-types'
import { loadWalletState } from '../state/state-store'
import {
  accountStateFor,
  type MiniscriptWalletRecord,
  type WalletRecord,
} from '../state/wallet-state'
import { chainClients } from './chain-clients'
import { analyzeDescriptor } from './miniscript-analysis'
import { pendingOutpoints } from './pending-spends'
import type { SyncResult } from './sync'

export type PathChoice = { pathIndex: number; path: SpendPath }

export type CurrentCoins = { utxos: WalletUtxo[]; context: SpendContext }

export const choosePathMessage = 'Choose how to spend from this wallet.'
export const notSoloMessage = "This seed can't complete that spend path alone."

// Paths this seed completes alone, among those the engine can finalize.
export function soloPathIndexes(
  record: MiniscriptWalletRecord,
  analysis: WalletAnalysis,
): number[] {
  return analysis.signablePaths.filter((pathIndex) =>
    completes(analysis.paths[pathIndex], record.localKeys),
  )
}

// Paths meant for more than one signature that these keys complete together, among those the
// engine can finalize: one Saffron holding them can spend along each alone.
export function heldPathIndexes(analysis: WalletAnalysis, keys: readonly number[]): number[] {
  return analysis.signablePaths.filter((pathIndex) => {
    const path = analysis.paths[pathIndex]

    return path !== undefined && summarizePath(path).signatureCount > 1 && completes(path, keys)
  })
}

// Keys Saffron doesn't hold that each complete a spend path alone, with what each such path waits
// for. A key's name is whoever named it's, and one named to read as nobody's, like unspendable_ on
// a Taproot key path, is still a key; and a path that waits still spends alone, after a wait that
// can be one block, or with a secret that whoever chose its digest knows. So the wallet's review
// says this in its own words. A block height or date the chain has passed waits for nothing; tip:
// null when none is held against it.
export function soloKeysAt(
  analysis: WalletAnalysis,
  heldKeys: readonly number[],
  tip: ChainTip | null,
): SoloKey[] {
  const paths = outsideSoloPaths(analysis, heldKeys).map(({ keys, waits }) => {
    const passed = waits.after !== null && tip !== null && absoluteLockReached(waits.after, tip)

    return { keys, waits: passed ? { ...waits, after: null } : waits }
  })
  const positions = [...new Set(paths.flatMap(({ keys }) => keys))].sort(
    (first, second) => first - second,
  )

  return positions.map((position) => {
    const waits = paths.flatMap((path) => (path.keys.includes(position) ? [path.waits] : []))
    const now = waits.find(
      ({ older, after, hashLocks }) => older === null && after === null && hashLocks === 0,
    )

    return { position, paths: now ? [now] : waits }
  })
}

// The same, reading the chain's tip only when a block height or a date decides it: one the chain
// has passed is no wait, though the path's own row still shows it.
export async function readSoloKeys(
  analysis: WalletAnalysis,
  heldKeys: readonly number[],
  network: WalletNetwork,
): Promise<SoloKey[]> {
  const locked = outsideSoloPaths(analysis, heldKeys).some(({ waits }) => waits.after !== null)
  const tip = locked ? chainTipOf(await (await chainClients(network)).esplora.tip(network)) : null

  return soloKeysAt(analysis, heldKeys, tip)
}

// Paths one signature completes, the keys on each that Saffron doesn't hold, and what each waits
// for.
function outsideSoloPaths(
  analysis: WalletAnalysis,
  heldKeys: readonly number[],
): { keys: number[]; waits: SoloPath }[] {
  return analysis.paths.flatMap((path) => {
    const { signers, older, after, hashLocks } = spendConditionsOf(path)
    const [group] = signers

    if (signers.length !== 1 || group?.threshold !== 1) return []

    const keys = group.keys.filter((position) => !heldKeys.includes(position))

    return keys.length > 0 ? [{ keys, waits: { older, after, hashLocks } }] : []
  })
}

function completes(path: SpendPath | undefined, keys: readonly number[]): boolean {
  if (!path) return false

  return path.signers.every(
    (group) => group.keys.filter((position) => keys.includes(position)).length >= group.threshold,
  )
}

// Paths this seed signs but can't complete alone, among those the engine can finalize.
export function cosignedPaths(
  record: MiniscriptWalletRecord,
  analysis: WalletAnalysis,
): CosignedSigners[] {
  const solo = soloPathIndexes(record, analysis)

  return analysis.signablePaths.flatMap((pathIndex) => {
    const path = analysis.paths[pathIndex]

    if (!path || solo.includes(pathIndex)) return []

    const own = path.signers.reduce(
      (count, group) =>
        count +
        Math.min(
          group.threshold,
          group.keys.filter((position) => record.localKeys.includes(position)).length,
        ),
      0,
    )

    if (own === 0) return []

    const summary = summarizePath(path)

    return [
      {
        ...summary,
        signatureCount: own,
        cosignerSignatures: summary.signatureCount - own,
        pathIndex,
      },
    ]
  })
}

// A miniscript wallet must name a path this seed completes; other wallets name none.
export async function choosePath(
  record: WalletRecord,
  pathIndex: number | null,
): Promise<PathChoice | null> {
  if (record.kind !== 'miniscript') {
    if (pathIndex !== null) throw new Error('Only miniscript wallets have spend paths')

    return null
  }

  if (pathIndex === null) throw new Error(choosePathMessage)

  const analysis = await analyzeDescriptor(record.descriptor, record.network)
  const path = analysis.paths[pathIndex]

  if (!path || !soloPathIndexes(record, analysis).includes(pathIndex)) {
    throw new Error(notSoloMessage)
  }

  return { pathIndex, path }
}

// A hash lock's secret is checked before anything is built, so a wrong one never reaches signing.
export function requireSecrets(choice: PathChoice | null, preimages: string[]): void {
  if (choice) {
    checkSecrets({ path: choice.path, preimages })

    return
  }

  if (preimages.length > 0) throw new Error('Only miniscript spend paths take secrets')
}

// Locks and pending spends can change after the sync a send is built from.
export async function currentCoins(
  sync: SyncResult,
  choice: PathChoice | null,
): Promise<CurrentCoins> {
  const [state, pending] = await Promise.all([loadWalletState(), pendingOutpoints(sync)])
  const context: SpendContext = {
    lockedOutpoints: new Set(accountStateFor(state, sync.walletId, sync.network).lockedOutpoints),
    tipHeight: sync.tipHeight,
    tipMedianTime: sync.tipMedianTime,
  }
  const unspent = sync.utxos.filter((utxo) => !pending.has(outpointOf(utxo)))

  return { utxos: unspent.map((utxo) => coinOnPath(utxo, choice)), context }
}

export function filterSpendable({ utxos, context }: CurrentCoins, feeRate: number): WalletUtxo[] {
  return utxos.filter((utxo) => isSpendable(utxo, context, feeRate))
}

export async function spendableCoins(
  sync: SyncResult,
  feeRate: number,
  choice: PathChoice | null,
): Promise<WalletUtxo[]> {
  return filterSpendable(await currentCoins(sync, choice), feeRate)
}

export function coinOnPath(utxo: WalletUtxo, choice: PathChoice | null): WalletUtxo {
  if (!choice || utxo.spend.kind !== 'script') return utxo

  return { ...utxo, spend: { ...utxo.spend, path: scriptPathOf(choice.path) } }
}

export function summarizePath(path: SpendPath): SpendPathSummary {
  return {
    signatureCount: path.signers.reduce((count, group) => count + group.threshold, 0),
    older: path.older,
    after: path.after,
    hashes: path.hashes,
  }
}
