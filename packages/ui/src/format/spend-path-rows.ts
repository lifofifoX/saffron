import { absoluteLockOf, absoluteLockReached, type ChainTip, relativeLockOf } from '@saffron/core'
import { describeBlocksFromNow, describeBlockWait } from './blocks-from-now'
import {
  describeAbsoluteLock,
  describeRelativeLock,
  describeSecrets,
  describeSigners,
  type SpendConditions,
} from './spend-conditions'

export type SpendPathRow = {
  who: string
  when: string | null // null when the path waits for nothing
  estimate: string | null // roughly how long, where blocks or the tip tell
}

// A spend path split into who signs and when, so a list of them reads at a glance. A wait counted
// from each coin's confirmation reads "After 52,560 blocks per coin", a block height "After block
// 940,000".
export function spendPathRow(
  conditions: SpendConditions,
  labelOf: (key: number) => string,
  tip: ChainTip | null,
): SpendPathRow {
  const who = [describeSigners(conditions, labelOf), describeSecrets(conditions.hashLocks)]
    .filter((part) => part !== null)
    .join(', ')

  return { who, when: describeWait(conditions), estimate: estimateOf(conditions, tip) }
}

// What a path waits for, like "After block 940,000 and after 144 blocks per coin", or null.
export function describeWait({
  older,
  after,
}: Pick<SpendConditions, 'older' | 'after'>): string | null {
  const waits = [
    ...(after === null ? [] : [describeAbsoluteLock(absoluteLockOf(after))]),
    ...(older === null ? [] : [`after ${describeRelativeLock(relativeLockOf(older))} per coin`]),
  ]
  const when = waits.join(' and ')

  return when === '' ? null : `${when.charAt(0).toUpperCase()}${when.slice(1)}`
}

function estimateOf(
  { older, after }: Pick<SpendConditions, 'older' | 'after'>,
  tip: ChainTip | null,
): string | null {
  if (after !== null) {
    if (!tip) return null
    if (!absoluteLockReached(after, tip)) return afterEstimate(after, tip)
    if (older === null) return 'Can spend now'
  }

  if (older === null) return null

  const lock = relativeLockOf(older)

  return lock.kind === 'blocks' ? describeBlockWait(lock.blocks) : null
}

function afterEstimate(after: number, tip: ChainTip): string | null {
  const lock = absoluteLockOf(after)

  return lock.kind === 'height' ? describeBlocksFromNow(lock.height - tip.tipHeight) : null
}
