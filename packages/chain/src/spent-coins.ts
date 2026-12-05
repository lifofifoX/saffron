import {
  type BitcoinNetwork,
  type CoinAddress,
  type CoinAssets,
  coinConfirmations,
  type WalletUtxo,
  walletCoin,
} from '@saffron/core'
import { mapWithConcurrency, requestConcurrency } from './concurrency'
import type { EsploraClient } from './esplora'
import { lockStartTimes } from './lock-start'
import { type OrdClient, readCoinAssets } from './ord'

export type SpentCoinOptions = {
  addresses: readonly CoinAddress[] // the wallet's own
  tipHeight: number
  readsLockStarts: boolean
  network: BitcoinNetwork
  spender?: string // only the coins this transaction spends
}

// Esplora leaves a coin out of its address's coins once a transaction in the mempool spends it,
// yet a replacement that pays more can spend it again. These are the wallet's coins among the
// outpoints that such a transaction spends, read as they were before it. ord indexes only blocks,
// so it still tells what each confirmed one carries.
export async function coinsSpentInMempool(
  { esplora, ord }: { esplora: EsploraClient; ord: OrdClient },
  outpoints: readonly string[],
  { addresses, tipHeight, readsLockStarts, network, spender: only }: SpentCoinOptions,
): Promise<WalletUtxo[]> {
  const spenders = await esplora.outputSpenders([...new Set(outpoints)])
  const spentInMempool = [...spenders].flatMap(([outpoint, spender]) =>
    spender !== null && spender.blockHeight === null && (!only || spender.txid === only)
      ? [outpoint]
      : [],
  )

  if (spentInMempool.length === 0) return []

  const own = new Map(addresses.map((address) => [address.address, address]))
  const fundingTxids = [...new Set(spentInMempool.map((outpoint) => outpoint.split(':')[0] ?? ''))]
  const fundings = new Map(
    await mapWithConcurrency(
      fundingTxids,
      requestConcurrency,
      async (txid) => [txid, await esplora.transaction(txid)] as const,
    ),
  )
  const found = spentInMempool.flatMap((outpoint) => {
    const [txid = '', position = ''] = outpoint.split(':')
    const vout = Number(position)
    const funding = fundings.get(txid)
    const output = funding?.outputs[vout]
    const address = output?.address ? own.get(output.address) : undefined

    if (!funding || !output || !address) return []

    return [
      {
        funding,
        address,
        utxo: { txid, vout, value: output.value, blockHeight: funding.blockHeight },
      },
    ]
  })

  if (found.length === 0) return []

  const blockHashes = found.flatMap(({ funding }) =>
    funding.blockHash === null ? [] : [funding.blockHash],
  )
  const [answers, lockStarts] = await Promise.all([
    readCoinAssets(
      ord,
      found.map(({ utxo }) => utxo),
    ),
    readsLockStarts ? lockStartTimes(esplora, blockHashes) : new Map<string, number>(),
  ])

  return found.map(({ funding, address, utxo }, position) =>
    walletCoin(
      utxo,
      address,
      answers[position] as CoinAssets,
      {
        confirmations: coinConfirmations(utxo, tipHeight, funding.isCoinbase),
        lockStartTime:
          funding.blockHash === null ? null : (lockStarts.get(funding.blockHash) ?? null),
      },
      network,
    ),
  )
}
