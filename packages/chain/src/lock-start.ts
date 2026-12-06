import { mapWithConcurrency, requestConcurrency } from './concurrency'
import type { EsploraBlock, EsploraClient } from './esplora'

// A block's parent and median time never change, so each answer is kept until the servers change.
// A read that started before then keeps its answers to itself.
const lockStarts = new Map<string, number>()
const blockMedianTimes = new Map<string, number>()
let generation = 0

export function forgetLockStartTimes(): void {
  lockStarts.clear()
  blockMedianTimes.clear()
  generation += 1
}

// BIP68 counts a time-based relative lock from the median time past of the block before the
// coin's block. Keyed by the coin's block hash.
export async function lockStartTimes(
  esplora: EsploraClient,
  blockHashes: readonly string[],
): Promise<Map<string, number>> {
  const startedIn = generation
  const times = new Map<string, number>()

  for (const hash of blockHashes) {
    const known = lockStarts.get(hash)

    if (known !== undefined) times.set(hash, known)
  }

  const unread = [...new Set(blockHashes)].filter((hash) => !times.has(hash))
  // A coin's block can be another's parent, so each block is read once.
  const blocks = new Map<string, Promise<EsploraBlock>>()
  const blockOf = (hash: string) => {
    const existing = blocks.get(hash)

    if (existing) return existing

    const read = esplora.block(hash).then((block) => {
      if (startedIn === generation) blockMedianTimes.set(hash, block.medianTime)

      return block
    })

    blocks.set(hash, read)

    return read
  }

  await mapWithConcurrency(unread, requestConcurrency, async (hash) => {
    const { previousBlockHash } = await blockOf(hash)

    if (previousBlockHash === null) throw new Error('A coin in the genesis block has no lock start')

    const parentMedian =
      (startedIn === generation ? blockMedianTimes.get(previousBlockHash) : undefined) ??
      (await blockOf(previousBlockHash)).medianTime

    times.set(hash, parentMedian)
    if (startedIn === generation) lockStarts.set(hash, parentMedian)
  })

  return times
}
