import { mapWithConcurrency, requestConcurrency } from './concurrency'

// Each distinct transaction once, a few at a time, so a spend of many coins doesn't flood Esplora.
export async function transactionHexes(
  esplora: { transactionHex: (txid: string) => Promise<string> },
  txids: readonly string[],
): Promise<Map<string, string>> {
  const distinct = [...new Set(txids)]
  const hexes = await mapWithConcurrency(distinct, requestConcurrency, (txid) =>
    esplora.transactionHex(txid),
  )

  return new Map(distinct.map((txid, position) => [txid, hexes[position] ?? '']))
}
