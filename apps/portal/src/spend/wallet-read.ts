import {
  type EsploraClient,
  lockStartTimes,
  mapWithConcurrency,
  type OrdClient,
  readCoinAssets,
  requestConcurrency,
} from '@saffron/chain'
import {
  type AddressChain,
  AddressScanLimitError,
  type ChainTip,
  type CoinAddress,
  type CoinAssets,
  chainTipOf,
  coinConfirmations,
  firstOrdinalsOnly,
  gapLimit,
  type LaneAddresses,
  maximumAddressIndex,
  networks,
  type SpendContext,
  scanAddressChain,
  type UsedIndexes,
  type WalletUtxo,
  walletCoin,
} from '@saffron/core'
import {
  type DerivedScript,
  type MiniscriptNetwork,
  needsLockStartTimes,
  ordinalsIndex,
  paymentIndexOnChain,
  roleAt,
  type WalletAnalysis,
} from '@saffron/miniscript'
import { deriveAddresses } from '../engine/engine-client'

export type WalletRead = ChainTip & {
  used: UsedIndexes
  addresses: LaneAddresses
  coinAddresses: CoinAddress[] // every address read for coins
  coins: WalletUtxo[]
}

export type ChainReaders = { esplora: EsploraClient; ord: OrdClient }

export const tooManyAddressesMessage = `This wallet has used addresses past index ${(maximumAddressIndex - gapLimit).toLocaleString('en-US')} on one lane, more than the portal reads.`

// The same reads Saffron's sync makes: each lane up to a full gap past its last used address,
// every unspent coin there, and ord's answer for each.
export async function readWallet(
  analysis: WalletAnalysis,
  network: MiniscriptNetwork,
  { esplora, ord }: ChainReaders,
): Promise<WalletRead> {
  const lanes = derivedLanes(analysis.descriptor, network)
  const [receive, change] = await Promise.all([
    usedOnLane(esplora, lanes, 'receive', [ordinalsIndex]),
    usedOnLane(esplora, lanes, 'change'),
  ])
  const used: UsedIndexes = { receive, change, ordinals: [] }
  const addresses: LaneAddresses = {
    ordinalsChain: false,
    ordinals: firstOrdinalsOnly(lanes.at('receive', ordinalsIndex).address),
    payment: (chain, index) => lanes.at(chain, paymentIndexOnChain(chain, index)).address,
  }
  const coinAddresses: CoinAddress[] = [
    coinAddress(analysis, lanes, 'receive', ordinalsIndex),
    ...used.receive.map((index) =>
      coinAddress(analysis, lanes, 'receive', paymentIndexOnChain('receive', index)),
    ),
    ...used.change.map((index) => coinAddress(analysis, lanes, 'change', index)),
  ]
  const histories = await mapWithConcurrency(coinAddresses, requestConcurrency, async (address) => {
    const [utxos, transactions] = await Promise.all([
      esplora.addressUtxos(address.address),
      esplora.addressTransactions(address.address),
    ])

    return { address, utxos, transactions }
  })
  const coinbases = new Set<string>()
  const unspent: { address: CoinAddress; utxo: (typeof histories)[number]['utxos'][number] }[] = []

  for (const { address, utxos, transactions } of histories) {
    for (const transaction of transactions) {
      if (transaction.isCoinbase) coinbases.add(transaction.txid)
    }

    for (const utxo of utxos) unspent.push({ address, utxo })
  }

  // Read tip after the histories, so no block they list is above it; asset and lock-start lookups
  // depend only on those histories and run beside it.
  const [tip, answers, lockStarts] = await Promise.all([
    esplora.tip(network),
    readCoinAssets(
      ord,
      unspent.map(({ utxo }) => utxo),
    ),
    needsLockStartTimes(analysis)
      ? lockStartTimes(
          esplora,
          unspent.flatMap(({ utxo }) => (utxo.blockHash === null ? [] : [utxo.blockHash])),
        )
      : Promise.resolve(new Map<string, number>()),
  ])
  const coins = unspent.map(({ address, utxo }, position) =>
    walletCoin(
      utxo,
      address,
      answers[position] as CoinAssets,
      {
        confirmations: coinConfirmations(utxo, tip.height, coinbases.has(utxo.txid)),
        lockStartTime: utxo.blockHash === null ? null : (lockStarts.get(utxo.blockHash) ?? null),
      },
      networks[network],
    ),
  )

  return { ...chainTipOf(tip), used, addresses, coinAddresses, coins }
}

// The portal has no coin locks; each member's own wallet keeps those, and the check every member
// runs on a proposal counts none. A payment drafted in Saffron brings that wallet's locked coins
// along, for the proposal made of it to pick none of.
export function spendContext(
  read: WalletRead,
  lockedOutpoints: ReadonlySet<string> = new Set(),
): SpendContext {
  return {
    lockedOutpoints,
    tipHeight: read.tipHeight,
    tipMedianTime: read.tipMedianTime,
  }
}

// Addresses by derivation index on the chain, derived as the scan reaches them.
type Lanes = {
  derive: (chain: AddressChain, indexes: number[]) => Promise<void>
  at: (chain: AddressChain, index: number) => DerivedScript
}

function derivedLanes(descriptor: string, network: MiniscriptNetwork): Lanes {
  const scripts: Record<AddressChain, Map<number, DerivedScript>> = {
    receive: new Map(),
    change: new Map(),
  }

  return {
    derive: async (chain, indexes) => {
      const missing = indexes.filter((index) => !scripts[chain].has(index))

      if (missing.length === 0) return

      for (const script of await deriveAddresses({
        descriptor,
        network,
        chain,
        indexes: missing,
      })) {
        scripts[chain].set(script.index, script)
      }
    },
    at: (chain, index) => {
      const script = scripts[chain].get(index)

      if (!script) throw new Error(`The portal didn't derive ${chain} address ${index}`)

      return script
    },
  }
}

function coinAddress(
  analysis: WalletAnalysis,
  lanes: Lanes,
  chain: AddressChain,
  index: number,
): CoinAddress {
  const script = lanes.at(chain, index)

  return {
    address: script.address,
    scriptPubKey: script.scriptPubKey,
    role: roleAt(chain, index),
    spend: {
      kind: 'script',
      outputType: analysis.outputType,
      walletId: analysis.checksum,
      chain,
      index,
      path: null,
    },
  }
}

// By payment index, like Saffron's own scan.
async function usedOnLane(
  esplora: EsploraClient,
  lanes: Lanes,
  chain: AddressChain,
  extraFirst: readonly number[] = [],
): Promise<number[]> {
  let pendingExtra = extraFirst

  return scanAddressChain({
    gapLimit,
    maximumAddressIndex,
    usedIndexes: [],
    addressesAt: async (indexes) => {
      const onChain = indexes.map((index) => paymentIndexOnChain(chain, index))
      const toDerive = pendingExtra.length > 0 ? [...pendingExtra, ...onChain] : onChain

      pendingExtra = []
      await lanes.derive(chain, toDerive)

      return onChain.map((index) => lanes.at(chain, index).address)
    },
    usedAmong: (list) => esplora.usedAddresses(list),
  }).catch((error: unknown) => {
    throw error instanceof AddressScanLimitError ? new Error(tooManyAddressesMessage) : error
  })
}
