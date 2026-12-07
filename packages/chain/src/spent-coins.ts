import {
  type BitcoinNetwork,
  type CoinAddress,
  type CoinAssets,
  coinConfirmations,
  outpointOf,
  type WalletUtxo,
  walletCoin,
} from '@saffron/core'
import { mapWithConcurrency, requestConcurrency } from './concurrency'
import type { EsploraClient } from './esplora'
import { lockStartTimes } from './lock-start'
import { type OrdClient, readCoinAssets } from './ord'

type CoinClients = { esplora: EsploraClient; ord: OrdClient }

export type SpentCoinOptions = {
  addresses: readonly CoinAddress[] // the wallet's own
  tipHeight: number
  readsLockStarts: boolean
  network: BitcoinNetwork
  spender?: string // only the coins this transaction spends
}

export type UnspentCoinOptions = Pick<SpentCoinOptions, 'readsLockStarts' | 'network'> & {
  coinAddress: (address: string) => CoinAddress | null // the wallet's own address, or null
  tipHeight: number | Promise<number> // or the read of the tip under way, which the coins' overlap
}

// Esplora leaves a coin out of its address's coins once a transaction in the mempool spends it,
// yet a replacement that pays more can spend it again. These are the wallet's coins among the
// outpoints that such a transaction spends, read as they were before it. ord indexes only blocks,
// so it still tells what each confirmed one carries.
export async function coinsSpentInMempool(
  clients: CoinClients,
  outpoints: readonly string[],
  { addresses, spender: only, ...options }: SpentCoinOptions,
): Promise<WalletUtxo[]> {
  const own = new Map(addresses.map((address) => [address.address, address]))
  const spenders = await clients.esplora.outputSpenders([...new Set(outpoints)])
  const spentInMempool = [...spenders].flatMap(([outpoint, spender]) =>
    spender !== null && spender.blockHeight === null && (!only || spender.txid === only)
      ? [outpoint]
      : [],
  )

  return walletCoinsAt(clients, spentInMempool, {
    ...options,
    coinAddress: (address) => own.get(address) ?? null,
  })
}

// The wallet's coins among these outpoints that nothing spends, in a block or the mempool, read
// as they are now. Their spenders and funding transactions are read together.
export async function unspentWalletCoins(
  clients: CoinClients,
  outpoints: readonly string[],
  options: UnspentCoinOptions,
): Promise<WalletUtxo[]> {
  const unique = [...new Set(outpoints)]
  const [spenders, coins] = await Promise.all([
    clients.esplora.outputSpenders(unique),
    walletCoinsAt(clients, unique, options),
  ])

  return coins.filter((coin) => spenders.get(outpointOf(coin)) === null)
}

async function walletCoinsAt(
  { esplora, ord }: CoinClients,
  outpoints: readonly string[],
  { coinAddress, tipHeight, readsLockStarts, network }: UnspentCoinOptions,
): Promise<WalletUtxo[]> {
  const fundingTxids = [...new Set(outpoints.map((outpoint) => outpoint.split(':')[0] ?? ''))]
  const tip = Promise.resolve(tipHeight)

  // Keep a tip read that rejects while funding transactions are still loading from going unheard.
  tip.catch(() => undefined)

  const fundingAnswers = await mapWithConcurrency(
    fundingTxids,
    requestConcurrency,
    async (txid) => [txid, await esplora.transaction(txid)] as const,
  )
  const fundings = new Map(fundingAnswers)
  const found = outpoints.flatMap((outpoint) => {
    const [txid = '', position = ''] = outpoint.split(':')
    const vout = Number(position)
    const funding = fundings.get(txid)
    const output = funding?.outputs[vout]
    const address = output?.address ? coinAddress(output.address) : null

    if (!funding || !output || !address) return []

    return [
      {
        funding,
        address,
        utxo: { txid, vout, value: output.value, blockHeight: funding.blockHeight },
      },
    ]
  })
  const blockHashes = found.flatMap(({ funding }) =>
    funding.blockHash === null ? [] : [funding.blockHash],
  )
  const [answers, lockStarts, height] = await Promise.all([
    readCoinAssets(
      ord,
      found.map(({ utxo }) => utxo),
    ),
    readsLockStarts ? lockStartTimes(esplora, blockHashes) : new Map<string, number>(),
    tip,
  ])

  return found.map(({ funding, address, utxo }, position) =>
    walletCoin(
      utxo,
      address,
      answers[position] as CoinAssets,
      {
        confirmations: coinConfirmations(utxo, height, funding.isCoinbase),
        lockStartTime:
          funding.blockHash === null ? null : (lockStarts.get(funding.blockHash) ?? null),
      },
      network,
    ),
  )
}
