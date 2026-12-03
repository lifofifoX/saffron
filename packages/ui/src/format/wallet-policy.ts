import { relativeLockOf } from '@saffron/core'
import { describeBlockWait } from './blocks-from-now'
import { type ScriptContext, scriptTypeNames } from './script-types'
import type { SpendConditions } from './spend-conditions'

type SignerGroup = SpendConditions['signers'][number]

// A concise one-line summary of a miniscript wallet's spending policy for headers and badges,
// such as "2-of-3 Taproot · Cosigned" or "Solo + ~1 yr recovery · Taproot". It reads from the side
// of the seed it is shown to: heldKeys are the positions of the wallet's keys that seed holds,
// soloPaths those of the paths it completes alone, and cosigns says whether it signs any other
// path, with cosigners. A seed that does neither holds a key no path it could sign along uses, and
// is told so.
export function describeWalletPolicy(options: {
  context: ScriptContext
  paths: readonly SpendConditions[]
  heldKeys: readonly number[]
  soloPaths: readonly number[]
  cosigns: boolean
}): string {
  const { context, paths, heldKeys, soloPaths, cosigns } = options
  const scriptLabel = scriptTypeNames[context]
  const solo = paths.filter((_path, position) => soloPaths.includes(position))
  const primary = describeStructure(paths, solo, heldKeys)

  if (solo.length > 0) return `${primary} · ${scriptLabel}`

  return `${primary} · ${scriptLabel} · ${cosigns ? 'Cosigned' : "Can't sign"}`
}

// The same policy summary without its script type, where the script type has a row of its own.
export function policyWithoutScriptType(summary: string, context: ScriptContext): string {
  const scriptLabel = scriptTypeNames[context]

  return summary
    .split(' · ')
    .filter((part) => part !== scriptLabel)
    .join(' · ')
}

function describeStructure(
  paths: readonly SpendConditions[],
  solo: readonly SpendConditions[],
  heldKeys: readonly number[],
): string {
  const canSpendAlone = solo.length > 0

  if (paths.length === 0) return 'Miniscript'

  const first = paths[0]

  // One path reads by its signers, a multisig such as 2-of-3 or the seed alone, and by its wait
  // when a wait is all it asks beside them. One that needs a preimage, a block height or a date
  // too would open later than that says, so it reads as a miniscript wallet and promises nothing.
  // So does one whose signers come in more than one group, such as one key of two and one of two
  // others: it is no multisig, and no seed's alone when the seed holds one of each, since the
  // other keys complete it without the seed.
  if (paths.length === 1 && first) {
    const [group] = first.signers
    const wait = soonestRelativeWait(paths)

    if (first.signers.length !== 1 || !group) return 'Miniscript'

    const multisig = group.keys.length > 1

    if (!multisig && !canSpendAlone) return 'Miniscript'

    const signers = multisig ? `${group.threshold}-of-${group.keys.length}` : 'Solo'

    if (isImmediate(first)) return multisig ? signers : 'Solo vault'
    if (wait) return `${signers} after ${wait}`

    return 'Miniscript'
  }

  // Any one of several keys, each on a path of its own, as Taproot writes a 1-of-N: every holder
  // spends now, so none of them reads as the owner with the others as backups.
  const loneKeys = paths.map(loneKeyOf)

  if (!loneKeys.includes(null) && new Set(loneKeys).size === paths.length) {
    return `1-of-${paths.length}`
  }

  // Decaying multisig: the same keys sign both paths, more of them with no lock, fewer after a wait
  // that is all the later path asks beside them. The paths come in the order the policy wrote
  // them, so either may be the later one.
  const decaying = paths.length === 2 ? decayingSignersOf(paths) : null

  if (decaying) return `${decaying.threshold}-of-${decaying.keys.length} decaying`

  // The seed's key spends alone now and no other key or group can: every other path waits after
  // each coin confirms, as a timed recovery or inheritance path does. A block height or a date may
  // have passed, and whoever made the wallet may know a hash lock's secret, so a path held shut by
  // those alone may be open to its signers now. A wallet someone else can also spend now is no
  // solo wallet with backups, and reads by its count of spend paths.
  const hasImmediateSolo = solo.some(isImmediate)
  const spendersNow = new Set(paths.filter((path) => path.older === null).map(loneKeyOf))
  const soleOwner = hasImmediateSolo && spendersNow.size === 1 && !spendersNow.has(null)
  // What the other keys do once the seed is lost, with every key it holds. A waiting path that
  // takes one of those is one more way to use the same seed, and recovers nothing, so its wait is
  // no recovery's.
  const recovery = soleOwner
    ? paths.filter((path) => path.older !== null && opensWithout(path, heldKeys))
    : []
  // The wait named is the soonest any of them opens, so none may ask for more than a wait: one
  // that does opens sooner or later than a wait says.
  const recoveryWait = recovery.every(onlyWaits) ? soonestRelativeWait(recovery) : null

  if (recovery.length > 0 && recoveryWait) return `Solo + ${recoveryWait} recovery`
  if (recovery.length > 0) return `Solo + ${recovery.length} backup`

  // The recovery key's side of the same wallet: it spends alone only once its own path opens. A
  // path of its own that a block height, a date or a secret holds shut may open sooner than the
  // wait would say.
  const soloWait = soonestRelativeWait(solo)

  if (soloWait && solo.every(onlyWaits)) return `Solo after ${soloWait}`

  return `${paths.length} spend paths`
}

// Who signs a decaying multisig while nothing waits, or null for any other pair of paths.
function decayingSignersOf(paths: readonly SpendConditions[]): SignerGroup | null {
  const now = paths.find(isImmediate)
  const later = paths.find(onlyWaits)

  if (now?.signers.length !== 1 || later?.signers.length !== 1) return null

  const [everyone] = now.signers
  const [fewer] = later.signers

  if (!everyone || !fewer || !sameKeys(everyone.keys, fewer.keys)) return null

  return fewer.threshold < everyone.threshold ? everyone : null
}

// A path its signers complete now: no wait, no block height or date, and no preimage to find.
function isImmediate(path: SpendConditions): boolean {
  return path.older === null && path.after === null && path.hashLocks === 0
}

// The one key that completes a path now with its signature alone, or null for any other path.
function loneKeyOf(path: SpendConditions): number | null {
  const [group] = path.signers
  const [key] = group?.keys ?? []

  if (!isImmediate(path) || path.signers.length !== 1) return null
  if (group?.threshold !== 1 || group.keys.length !== 1 || key === undefined) return null

  return key
}

// Whether a path's signers can still be found among the wallet's keys other than those given.
function opensWithout(path: SpendConditions, keys: readonly number[]): boolean {
  return path.signers.every(
    (group) => group.keys.filter((key) => !keys.includes(key)).length >= group.threshold,
  )
}

function sameKeys(first: readonly number[], second: readonly number[]): boolean {
  return first.length === second.length && first.every((key) => second.includes(key))
}

// A path that asks, beside its signatures, only for a wait after each coin confirms.
function onlyWaits(path: SpendConditions): boolean {
  return path.older !== null && path.after === null && path.hashLocks === 0
}

// The wait a summary names is all that path asks beside its signatures, so a path that also waits
// for a block height or needs a preimage counts for none. Waits are named in blocks: one counted in
// time opens by the clock, sooner or later than any count of blocks says, so beside one no wait is
// the soonest.
function soonestRelativeWait(paths: readonly SpendConditions[]): string | null {
  const waits = paths.flatMap((path) =>
    onlyWaits(path) && path.older !== null ? [relativeLockOf(path.older)] : [],
  )
  const blocks = waits.flatMap((wait) => (wait.kind === 'blocks' ? [wait.blocks] : []))

  if (blocks.length === 0 || blocks.length < waits.length) return null

  return shortWaitLabel(Math.min(...blocks))
}

// Blocks come about every 10 minutes, so a wait in them is a rough time, and reads as one: "~1 yr".
function shortWaitLabel(blocks: number): string {
  if (blocks >= 52_000 && blocks <= 53_200) return '~1 yr'

  return describeBlockWait(blocks).replace(/^about /, '~')
}
