import { isCount } from '@saffron/core'
import type { HashLock, SignerGroup, SpendBranch, SpendPath } from './types'

// Each hash lock's digest, as hex characters.
export const digestLengths: Record<HashLock['kind'], number> = {
  sha256: 64,
  hash256: 64,
  ripemd160: 40,
  hash160: 40,
}

// A path from a page or a posted event, rebuilt field by field in the engine's shape, so nothing deeper
// than a real path reaches the code that compares paths. Null when it isn't one.
export function parseSpendPath(value: unknown): SpendPath | null {
  if (!isRecord(value)) return null

  const branch = parseBranch(value.branch)
  const signers = listOf(value.signers, parseSignerGroup)
  const hashes = listOf(value.hashes, parseHashLock)
  const { older, after, sequence, lockTime, inputWeight } = value

  if (!branch || !signers || !hashes) return null
  if (!isCountOrNull(older) || !isCountOrNull(after)) return null
  if (!isUint32(sequence) || !isUint32(lockTime)) return null
  if (!isCount(inputWeight) || inputWeight === 0) return null

  return { branch, signers, older, after, hashes, sequence, lockTime, inputWeight }
}

function parseBranch(value: unknown): SpendBranch | null {
  if (!isRecord(value)) return null
  if (value.kind === 'key' || value.kind === 'script') return { kind: value.kind }
  if (value.kind !== 'leaf' || !isCount(value.leaf) || !isCount(value.depth)) return null

  return { kind: 'leaf', leaf: value.leaf, depth: value.depth }
}

function parseSignerGroup(value: unknown): SignerGroup | null {
  if (!isRecord(value) || !isCount(value.threshold)) return null

  const keys = listOf(value.keys, (key) => (isCount(key) ? key : null))

  return keys ? { threshold: value.threshold, keys } : null
}

function parseHashLock(value: unknown): HashLock | null {
  if (!isRecord(value) || !isHashKind(value.kind) || typeof value.digest !== 'string') return null

  const pattern = new RegExp(`^[0-9a-f]{${digestLengths[value.kind]}}$`)

  return pattern.test(value.digest) ? { kind: value.kind, digest: value.digest } : null
}

function isHashKind(value: unknown): value is HashLock['kind'] {
  return typeof value === 'string' && Object.hasOwn(digestLengths, value)
}

function listOf<Item>(value: unknown, parse: (item: unknown) => Item | null): Item[] | null {
  if (!Array.isArray(value)) return null

  const items = value.map(parse)

  return items.some((item) => item === null) ? null : (items as Item[])
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCountOrNull(value: unknown): value is number | null {
  return value === null || isCount(value)
}

function isUint32(value: unknown): value is number {
  return isCount(value) && value <= 0xffff_ffff
}
