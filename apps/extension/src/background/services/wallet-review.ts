import { checkKeyNames, shownKeyNames, type WalletAnalysis } from '@saffron/miniscript'
import { spendConditionsOf } from '@saffron/ui'
import type { ApprovalKey, ImportReview, WalletReview } from '../../shared/approval-types'
import type { WalletNetwork } from '../../shared/wallet-types'
import { loadWalletState } from '../state/state-store'
import { setupAddresses } from './miniscript-addresses'
import { analyzeWithoutCaching } from './miniscript-analysis'
import { newWalletProblem, readImport, requireParent, seedsHolding } from './miniscript-wallets'
import { loadSettings } from './settings'
import { heldPathIndexes, readSoloKeys } from './spend-paths'
import { keyNamesFromParents, ownWalletNames } from './wallet-key-names'
import { walletName } from './wallets'

// What a wallet to add is, for the user to check before Saffron takes it: its keys as Saffron will
// name them, who can spend, what this Saffron completes alone, and the two addresses every
// cosigner compares. A site's window shows it, and so does the popup before it adds pasted text or
// a backup found on chain.
export async function walletReview(
  analysis: WalletAnalysis,
  network: WalletNetwork,
  names: readonly string[],
): Promise<WalletReview> {
  const { parents, heldKeys, problem } = await seedsHolding(analysis, network)
  const keyNames = keyNamesFromParents(names, analysis, parents, await ownWalletNames())

  return {
    parents,
    keys: approvalKeys(analysis, keyNames),
    // A refused wallet's claims aren't checked, so nothing is said of which keys Saffron holds or
    // what they complete.
    heldKeys: problem ? [] : heldKeys,
    paths: analysis.paths.map(spendConditionsOf),
    heldPaths: problem ? [] : heldPathIndexes(analysis, heldKeys),
    soloKeys: problem ? [] : await readSoloKeys(analysis, heldKeys, network),
    addresses: await setupAddresses(analysis.descriptor, network),
    problem,
  }
}

export function approvalKeys(analysis: WalletAnalysis, names: readonly string[]): ApprovalKey[] {
  const shown = shownKeyNames(analysis, names)

  return analysis.keys.flatMap((key, position) =>
    key.unspendable ? [] : [{ position, expression: key.expression, name: shown[position] ?? '' }],
  )
}

// A descriptor or backup as Saffron would add it under this seed, with why it wouldn't.
export async function reviewImport({
  parentWalletId,
  text,
}: {
  parentWalletId: string
  text: string
}): Promise<ImportReview> {
  const parent = await requireParent(parentWalletId)
  const { network } = await loadSettings()
  const source = await readImport(text, network)
  const analysis = await analyzeWithoutCaching(source.descriptor, network)

  if (source.keyNames) checkKeyNames(source.keyNames, analysis)

  const { parents, problem, ...review } = await walletReview(
    analysis,
    network,
    source.keyNames ?? [],
  )
  const ownKeys = parents.find((candidate) => candidate.walletId === parent.id)?.localKeys
  const notThisSeed = ownKeys ? null : "None of this wallet's keys belong to this recovery phrase"

  return {
    ...review,
    name: walletName(source.name, await loadWalletState()),
    ownKeys: ownKeys ?? [],
    problem: problem ?? notThisSeed ?? (await newWalletProblem(analysis, network)),
  }
}
