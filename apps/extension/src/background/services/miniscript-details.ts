import { namedScript, shownKeyNames } from '@saffron/miniscript'
import { spendConditionsOf } from '@saffron/ui'
import type { MiniscriptDetails } from '../../shared/wallet-types'
import { loadWalletState } from '../state/state-store'
import { analyzeDescriptor } from './miniscript-analysis'
import { seedsHolding } from './miniscript-wallets'
import { policySummaryOf, scriptContextOf } from './policy-summary'
import { heldPathIndexes, soloKeysAt } from './spend-paths'
import { lastSyncedTip } from './sync'
import { keyNamesFromParents, seedWalletNames } from './wallet-key-names'

export async function miniscriptDetails(walletId: string): Promise<MiniscriptDetails> {
  const { wallets } = await loadWalletState()
  const record = wallets.find((wallet) => wallet.id === walletId)

  if (record?.kind !== 'miniscript') throw new Error('Only miniscript wallets have details')

  const parent = wallets.find((wallet) => wallet.id === record.parentWalletId)

  if (!parent) throw new Error("This wallet's recovery phrase is no longer in Saffron")

  const analysis = await analyzeDescriptor(record.descriptor, record.network)
  const { parents, heldKeys } = await seedsHolding(analysis, record.network)
  const keyNames = keyNamesFromParents(
    record.keyNames ?? [],
    analysis,
    parents,
    seedWalletNames(wallets),
  )
  const policy = policySummaryOf(record, analysis)

  return {
    parentName: parent.name,
    context: scriptContextOf(analysis),
    policySummary: policy.summary,
    signs: policy.canSpendAlone || policy.cosigns,
    // A record from before wallets kept their invite link has none, like one added from a backup.
    portalLinked: Boolean(record.inviteLink),
    script: namedScript(analysis, keyNames),
    descriptor: analysis.descriptor,
    checksum: analysis.checksum,
    keyNames: shownKeyNames(analysis, keyNames),
    keys: analysis.keys.flatMap((key, position) =>
      key.unspendable
        ? []
        : [{ position, expression: key.expression, yours: record.localKeys.includes(position) }],
    ),
    paths: analysis.paths.map(spendConditionsOf),
    heldPaths: heldPathIndexes(analysis, heldKeys),
    // Details opens with the chain's servers down too, so it reads none: a block height or a
    // date is held against the tip of the wallet's last read, and without one is still to come.
    soloKeys: soloKeysAt(analysis, heldKeys, lastSyncedTip(record.id, record.network)),
  }
}
