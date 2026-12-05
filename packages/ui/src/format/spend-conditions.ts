import {
  type AbsoluteLock,
  absoluteLockOf,
  type RelativeLock,
  relativeLockOf,
  relativeTimeUnit,
} from '@saffron/core'

// How Saffron and the portal word a spend path, so both describe a wallet the same way.

export type SpendConditions = {
  signers: { threshold: number; keys: number[] }[]
  older: number | null
  after: number | null
  hashLocks: number
}

// The engine's spend path, read structurally so this package needs no engine.
export function spendConditionsOf(path: {
  signers: SpendConditions['signers']
  older: number | null
  after: number | null
  hashes: readonly unknown[]
}): SpendConditions {
  return {
    signers: path.signers,
    older: path.older,
    after: path.after,
    hashLocks: path.hashes.length,
  }
}

const timeUnits: [string, number][] = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
]

const utcMonths = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const

let englishNumber: Intl.NumberFormat | null = null

function formatEnglishNumber(value: number): string {
  englishNumber ??= new Intl.NumberFormat('en-US')
  return englishNumber.format(value)
}

export function describeConditions(
  conditions: SpendConditions,
  labelOf: (key: number) => string,
): string {
  return [
    describeSigners(conditions, labelOf),
    describeTimelock(conditions),
    describeSecrets(conditions.hashLocks),
  ]
    .filter((part) => part !== null)
    .join(', ')
}

// "Owner", or "Any 2 of Alice, Bob and Carol"
export function describeSigners(
  conditions: Pick<SpendConditions, 'signers'>,
  labelOf: (key: number) => string,
): string {
  return conditions.signers
    .map((group) => describeGroup(group.threshold, group.keys.map(labelOf)))
    .join(', plus ')
}

// "Needs 1 more: Bob or Carol", or null once every group has its signatures
export function describeMissingSigners(
  conditions: Pick<SpendConditions, 'signers'>,
  signed: readonly number[],
  labelOf: (key: number) => string,
): string | null {
  const missing = missingSigners(conditions, signed)

  if (missing.length === 0) return null

  const total = missing.reduce((sum, group) => sum + group.needed, 0)

  return `Needs ${total} more: ${describeMissing(missing, labelOf)}`
}

// "Bob", "Bob or Carol" or "any 2 of Bob, Carol and Dave": who signs a path beside the keys given,
// or null when those complete it
export function describeOtherSigners(
  conditions: Pick<SpendConditions, 'signers'>,
  held: readonly number[],
  labelOf: (key: number) => string,
): string | null {
  const missing = missingSigners(conditions, held)

  return missing.length === 0 ? null : describeMissing(missing, labelOf)
}

type MissingSigners = { needed: number; keys: number[] }

// What each group still needs beside the keys given, and which of its keys can give it.
function missingSigners(
  conditions: Pick<SpendConditions, 'signers'>,
  given: readonly number[],
): MissingSigners[] {
  return conditions.signers.flatMap((group) => {
    const keys = group.keys.filter((key) => !given.includes(key))
    const needed = group.threshold - (group.keys.length - keys.length)

    return needed > 0 ? [{ needed, keys }] : []
  })
}

function describeMissing(
  missing: readonly MissingSigners[],
  labelOf: (key: number) => string,
): string {
  return missing
    .map(({ needed, keys }) => describeNeeded(needed, keys.map(labelOf)))
    .join(', plus ')
}

export function describeSecrets(hashLocks: number): string | null {
  if (hashLocks === 0) return null

  return `with ${hashLocks === 1 ? 'a secret' : `${hashLocks} secrets`}`
}

// As miniscript writes the lock, the digest cut short: sha256(0123abcd…89ef)
export function describeHashLock(lock: { kind: string; digest: string }): string {
  return `${lock.kind}(${lock.digest.slice(0, 8)}…${lock.digest.slice(-4)})`
}

export function describeTimelock({
  older,
  after,
}: Pick<SpendConditions, 'older' | 'after'>): string | null {
  const parts = [
    ...(older === null
      ? []
      : [`${describeRelativeLock(relativeLockOf(older))} after each coin confirms`]),
    ...(after === null ? [] : [describeAbsoluteLock(absoluteLockOf(after))]),
  ]

  return parts.length > 0 ? parts.join(', ') : null
}

// "144 blocks", or a time lock as "about 30 days"
export function describeRelativeLock(lock: RelativeLock): string {
  if (lock.kind === 'blocks') return counted(lock.blocks, 'block')

  // Locks step by 512 seconds, so one a step short of a day or an hour still reads as one.
  const [unit, unitSeconds] = timeUnits.find(
    ([, seconds]) => lock.seconds + relativeTimeUnit > seconds,
  ) ?? ['minute', 60]

  return `about ${counted(Math.max(1, Math.round(lock.seconds / unitSeconds)), unit)}`
}

// "after block 56,077", or "after 1 March 2027, 12:00 UTC"
export function describeAbsoluteLock(lock: AbsoluteLock): string {
  if (lock.kind === 'height') return `after block ${formatEnglishNumber(lock.height)}`

  return `after ${describeUtcTime(lock.time)}`
}

// A Unix time as 1 March 2027, 12:00 UTC
export function describeUtcTime(time: number): string {
  const date = new Date(time * 1000)
  const month = utcMonths[date.getUTCMonth()] ?? ''
  const clock = `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`

  return `${date.getUTCDate()} ${month} ${date.getUTCFullYear()}, ${clock} UTC`
}

function counted(count: number, unit: string): string {
  return `${formatEnglishNumber(count)} ${count === 1 ? unit : `${unit}s`}`
}

function describeGroup(threshold: number, labels: string[]): string {
  if (labels.length === 1) return labels[0] ?? ''

  const list = listed(labels, 'and')

  return threshold === labels.length ? list : `Any ${threshold} of ${list}`
}

function describeNeeded(needed: number, labels: string[]): string {
  if (needed === labels.length) return listed(labels, 'and')
  if (needed === 1) return listed(labels, 'or')

  return `any ${needed} of ${listed(labels, 'and')}`
}

// "Alice", "Alice and Bob", "Alice, Bob or Carol"
function listed(labels: string[], joiner: 'and' | 'or'): string {
  if (labels.length === 1) return labels[0] ?? ''

  return `${labels.slice(0, -1).join(', ')} ${joiner} ${labels.at(-1)}`
}
