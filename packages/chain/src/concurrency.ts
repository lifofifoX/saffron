export const requestConcurrency = 6

// How many addresses' stats are read at once. An honest answer is a few hundred bytes whatever the
// address holds, where whoever pays an address sizes its coins and history, so more of these run
// together: as many as a scan of three chains asks at once.
export const statsConcurrency = 3 * requestConcurrency

export function chunksOf<Item>(items: readonly Item[], size: number): Item[][] {
  const chunks: Item[][] = []

  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size))
  }

  return chunks
}

export async function mapWithConcurrency<Item, Result>(
  items: readonly Item[],
  limit: number,
  map: (item: Item, signal: AbortSignal) => Promise<Result>,
): Promise<Result[]> {
  if (items.length === 0) return []

  const results = new Array<Result>(items.length)
  const controller = new AbortController()
  let nextPosition = 0

  // One failure fails the whole map, aborting in-flight siblings and stopping further starts.
  async function worker(): Promise<void> {
    while (nextPosition < items.length) {
      const position = nextPosition

      nextPosition += 1

      try {
        results[position] = await map(items[position] as Item, controller.signal)
      } catch (error) {
        nextPosition = items.length
        controller.abort(error)
        throw error
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))

  return results
}
