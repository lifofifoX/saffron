import { type EsploraUtxo, readCoinAssets } from '@saffron/chain'
import {
  addressOfScript,
  type ChainTip,
  type CoinAssets,
  chainTipOf,
  coinbaseMaturity,
  coinConfirmations,
  confirmationsAt,
  networks,
  outpointOf,
  type PreviousOutput,
  readPsbt,
  sighashCommitment,
  type ToSignInput,
  type WalletUtxo,
  walletCoin,
} from '@saffron/core'
import { hex } from '@scure/base'
import { buildNetwork } from '../../config/network'
import { sessionKeys } from '../../shared/storage-keys'
import type { WalletNetwork, WalletSnapshot } from '../../shared/wallet-types'
import { storedUsedIndexes } from '../state/address-indexes'
import { loadWalletState } from '../state/state-store'
import {
  type AccountState,
  accountStateFor,
  accountStateKey,
  type WalletRecord,
} from '../state/wallet-state'
import { readStorage } from '../storage/extension-storage'
import {
  discoverUsedIndexes,
  foundNewlyUsed,
  ownAddressesForAccount,
  recordUsedIndexes,
} from './address-discovery'
import { chainClients } from './chain-clients'
import { primaryOrdinalsAddress } from './ordinals-addresses'
import { releaseReplacedSpends } from './pending-spends'
import { LockedError, onLock, requireSameSession, watchForLock } from './session'
import { rethrowAsChainRead, siteSync } from './site-sync'
import {
  otherWalletMessage,
  type SyncResult,
  syncError,
  syncGeneration,
  warmSyncResult,
} from './sync'
import { type WalletAddress, type WalletAddresses, walletAddresses } from './wallet-addresses'
import { requireActiveWallet } from './wallets'

type ListingPsbtInput = {
  psbt: Uint8Array
  transaction?: ReturnType<typeof readPsbt>
  toSign: readonly ToSignInput[] | null
}

export type ListingSyncRead = ChainTip & {
  addresses: WalletAddresses
  utxos: WalletUtxo[]
  snapshot: WalletSnapshot | null
}

export type MarketListingBase = ChainTip & {
  ordinalsAddress: string
  ordinalsUtxos: EsploraUtxo[]
  snapshot: WalletSnapshot | null
}

type CachedAddressUtxos = { readAt: number; utxos: EsploraUtxo[] }

type CachedCoinAssets = {
  blockHash: string
  assets: CoinAssets
}

type ListingCache = {
  scope: string
  tip: (ChainTip & { readAt: number }) | null
  scannedAt: number
  ordVerifiedAt: number
  addresses: Map<string, CachedAddressUtxos>
  coins: Map<string, CachedCoinAssets>
}

let listingCache: ListingCache | null = null
let marketBaseInFlight: {
  key: string
  generation: number
  promise: Promise<MarketListingBase>
} | null = null
let marketBaseCache: {
  key: string
  generation: number
  readAt: number
  base: MarketListingBase
} | null = null
let coinbaseCacheScope = ''
const coinbaseCache = new Map<string, { blockHash: string; isCoinbase: boolean }>()

onLock(() => {
  listingCache = null
  marketBaseInFlight = null
  marketBaseCache = null
  coinbaseCache.clear()
})

function cacheFor(scope: string): ListingCache {
  if (listingCache?.scope === scope) return listingCache

  listingCache = {
    scope,
    tip: null,
    scannedAt: 0,
    ordVerifiedAt: 0,
    addresses: new Map(),
    coins: new Map(),
  }

  return listingCache
}

function coinbaseMapFor(esploraUrl: string) {
  if (coinbaseCacheScope !== esploraUrl) {
    coinbaseCacheScope = esploraUrl
    coinbaseCache.clear()
  }

  return coinbaseCache
}

async function requireActiveTarget(record: WalletRecord, network: WalletNetwork): Promise<void> {
  if (network !== buildNetwork() || (await requireActiveWallet()).id !== record.id) {
    throw new Error(otherWalletMessage)
  }
}

// A listing PSBT signs only its own inputs under SINGLE|ANYONECANPAY, so when no full sync is
// already warm it needs only the current coins at the wallet addresses those inputs touch, the tip
// and ord's assets for those coins, instead of scanning and paging every historical address.
export async function readListingSync(
  record: WalletRecord,
  network: WalletNetwork,
  accountState: AccountState,
  requests: readonly ListingPsbtInput[],
  maximumAgeMilliseconds: number,
): Promise<ListingSyncRead | null> {
  if (!accountState.scanned || record.kind === 'miniscript') return null

  const lockedSince = watchForLock()
  const bitcoinNetwork = networks[network]
  const transactions = requests.map((request) => request.transaction ?? readPsbt(request.psbt))

  if (transactions.length > 1) {
    const earlierTxids = new Set<string>()
    for (const transaction of transactions) {
      for (let index = 0; index < transaction.inputsLength; index += 1) {
        const txid = transaction.getInput(index).txid
        if (txid && earlierTxids.has(hex.encode(txid))) return null
      }
      earlierTxids.add(transaction.id)
    }
  }

  const [addresses, snapshot] = await Promise.all([
    walletAddresses(record, bitcoinNetwork),
    readStorage<WalletSnapshot>('session', sessionKeys.snapshot(record.id, network)),
  ])
  const ownAddress = ownAddressesForAccount(addresses, accountState)
  const snapshotAddresses = new Map(snapshot?.utxos.map((utxo) => [utxo.outpoint, utxo.address]))
  const touchedAddresses = new Map<string, WalletAddress>()
  const candidateOutpoints = new Set<string>()
  let needsAddressScan = false

  for (const [position, transaction] of transactions.entries()) {
    const toSign = requests[position]?.toSign ?? null
    const ownInputIndexes: number[] = []

    for (let index = 0; index < transaction.inputsLength; index += 1) {
      const input = transaction.getInput(index)
      if (!input.txid || input.index === undefined) return null

      const outpoint = `${hex.encode(input.txid)}:${input.index}`
      const script = input.witnessUtxo?.script ?? input.nonWitnessUtxo?.outputs[input.index]?.script
      const inputAddress = script
        ? addressOfScript(script, bitcoinNetwork)
        : (snapshotAddresses.get(outpoint) ??
          toSign?.find((entry) => entry.index === index)?.address ??
          null)

      if (inputAddress === null && !script) return null

      const own = inputAddress ? ownAddress(inputAddress) : null
      if (!own || !inputAddress) {
        needsAddressScan = true
        continue
      }

      // Multi-PSBT batches with non-SegWit wallet inputs can change txid when signed.
      if (transactions.length > 1 && input.nonWitnessUtxo && !input.witnessUtxo) return null

      ownInputIndexes.push(index)
      candidateOutpoints.add(outpoint)
      if (!touchedAddresses.has(inputAddress)) {
        touchedAddresses.set(
          inputAddress,
          own.role === 'ordinals'
            ? addresses.ordinals(own.index)
            : addresses.payment(own.role, own.index),
        )
      }
    }

    const askedIndexes = toSign ? toSign.map((entry) => entry.index) : ownInputIndexes
    if (askedIndexes.length === 0) return null

    for (const index of askedIndexes) {
      if (index < 0 || index >= transaction.inputsLength || index >= transaction.outputsLength) {
        return null
      }
      const sighashType = transaction.getInput(index).sighashType
      if (sighashType === undefined || sighashCommitment(sighashType, true) !== 'listing') {
        return null
      }
    }

    for (let outputIndex = 0; outputIndex < transaction.outputsLength; outputIndex += 1) {
      const outputScript = transaction.getOutput(outputIndex).script
      const outputAddress = outputScript ? addressOfScript(outputScript, bitcoinNetwork) : null
      if (outputAddress !== null && !ownAddress(outputAddress)) {
        needsAddressScan = true
      }
    }

    if (toSign && askedIndexes.some((index) => !ownInputIndexes.includes(index))) return null
  }

  const startedGeneration = syncGeneration()
  const readChain = async (): Promise<ListingSyncRead | null> => {
    const clients = await chainClients(network)
    const { endpoints, esplora, ord } = clients
    const scope = `${accountStateKey(record.id, network)}:${endpoints.esploraUrl}:${endpoints.ordUrl}:${startedGeneration}`
    const cache = cacheFor(scope)
    const coinbases = coinbaseMapFor(endpoints.esploraUrl)
    const isFresh = (readAt: number) => Date.now() - readAt < maximumAgeMilliseconds

    try {
      const addressEntries = [...touchedAddresses.entries()]
      const staleAddresses = addressEntries.filter(([address]) => {
        const cached = cache.addresses.get(address)
        return !cached || !isFresh(cached.readAt)
      })
      const cachedTip = cache.tip && isFresh(cache.tip.readAt) ? cache.tip : null
      const shouldScan = needsAddressScan && !isFresh(cache.scannedAt)

      const [fetchedAddressUtxos, tip, scannedUsed] = await Promise.all([
        Promise.all(
          staleAddresses.map(async ([address]) => ({
            address,
            utxos: await esplora.addressUtxos(address),
          })),
        ),
        cachedTip
          ? Promise.resolve<ChainTip>(cachedTip)
          : esplora.tip(network).then((rawTip) => {
              const resolved = chainTipOf(rawTip)
              cache.tip = { ...resolved, readAt: Date.now() }
              return resolved
            }),
        shouldScan ? discoverUsedIndexes(addresses, accountState, esplora) : null,
      ])

      const readAt = Date.now()
      for (const { address, utxos } of fetchedAddressUtxos) {
        cache.addresses.set(address, { readAt, utxos })
      }

      if (scannedUsed) {
        if (syncGeneration() === startedGeneration) {
          await recordUsedIndexes(record.id, network, scannedUsed)
        }
        if (foundNewlyUsed(storedUsedIndexes(accountState), scannedUsed)) return null
        cache.scannedAt = readAt
      }

      const allOutpoints = new Set<string>()
      for (const [address] of addressEntries) {
        for (const utxo of cache.addresses.get(address)?.utxos ?? []) {
          allOutpoints.add(outpointOf(utxo))
        }
      }
      const pending = await releaseReplacedSpends(
        { walletId: record.id, network },
        allOutpoints,
        async (txid) => (await esplora.transaction(txid)) !== null,
      )

      const matched: { utxo: EsploraUtxo; walletAddress: WalletAddress }[] = []
      for (const [address, walletAddress] of addressEntries) {
        for (const utxo of cache.addresses.get(address)?.utxos ?? []) {
          const point = outpointOf(utxo)
          if (!candidateOutpoints.has(point) || pending.has(point)) continue
          matched.push({ utxo, walletAddress })
        }
      }

      const ordFresh = isFresh(cache.ordVerifiedAt)
      const uncachedMatches: { position: number; utxo: EsploraUtxo }[] = []
      for (const [position, { utxo }] of matched.entries()) {
        if (utxo.blockHeight === null || utxo.blockHash === null) continue
        const cachedCoin = cache.coins.get(outpointOf(utxo))
        if (!ordFresh || !cachedCoin || cachedCoin.blockHash !== utxo.blockHash) {
          uncachedMatches.push({ position, utxo })
        }
      }

      const immatureTxids = [
        ...new Set(
          matched.flatMap(({ utxo }) => {
            if (
              utxo.blockHeight === null ||
              utxo.blockHash === null ||
              confirmationsAt(utxo.blockHeight, tip.tipHeight) >= coinbaseMaturity
            ) {
              return []
            }
            const knownCoinbase = coinbases.get(utxo.txid)
            return knownCoinbase?.blockHash === utxo.blockHash ? [] : [utxo.txid]
          }),
        ),
      ]

      const [fetchedAssets, fetchedTransactions] = await Promise.all([
        uncachedMatches.length > 0
          ? readCoinAssets(
              ord,
              uncachedMatches.map(({ utxo }) => utxo),
            )
          : [],
        Promise.all(
          immatureTxids.map(async (txid) => [txid, await esplora.transaction(txid)] as const),
        ),
      ])

      if (uncachedMatches.length > 0) cache.ordVerifiedAt = Date.now()

      const coinbaseByTxid = new Map(
        fetchedTransactions.map(([txid, transaction]) => [txid, transaction?.isCoinbase === true]),
      )

      for (const { utxo } of matched) {
        const isCoinbase = coinbaseByTxid.get(utxo.txid)
        if (isCoinbase !== undefined && utxo.blockHash) {
          coinbases.set(utxo.txid, { blockHash: utxo.blockHash, isCoinbase })
        }
      }

      const assetByPosition = new Map<number, CoinAssets>()
      for (const [assetIndex, { position, utxo }] of uncachedMatches.entries()) {
        const assets = fetchedAssets[assetIndex]
        if (!assets) continue
        assetByPosition.set(position, assets)
        if (assets.indexed && utxo.blockHash) {
          cache.coins.set(outpointOf(utxo), {
            blockHash: utxo.blockHash,
            assets,
          })
        }
      }

      const unconfirmedAssets: CoinAssets = { indexed: false, inscriptions: [] }

      const utxos = matched.map(({ utxo, walletAddress }, position) => {
        const point = outpointOf(utxo)
        const cachedCoin =
          utxo.blockHash !== null && cache.coins.get(point)?.blockHash === utxo.blockHash
            ? cache.coins.get(point)
            : undefined
        const assets =
          utxo.blockHeight === null
            ? unconfirmedAssets
            : (assetByPosition.get(position) ?? cachedCoin?.assets ?? unconfirmedAssets)
        const knownCoinbase =
          utxo.blockHash !== null && coinbases.get(utxo.txid)?.blockHash === utxo.blockHash
            ? coinbases.get(utxo.txid)?.isCoinbase
            : undefined
        const isCoinbase = coinbaseByTxid.get(utxo.txid) ?? knownCoinbase ?? false

        return walletCoin(
          utxo,
          walletAddress,
          assets,
          {
            confirmations: coinConfirmations(utxo, tip.tipHeight, isCoinbase),
            lockStartTime: null,
          },
          bitcoinNetwork,
        )
      })

      return { addresses, ...tip, utxos, snapshot }
    } catch (error) {
      throw syncError(error, endpoints)
    }
  }

  const result = await readChain().catch((error: unknown) => {
    if (error instanceof LockedError || lockedSince()) throw new LockedError()
    return rethrowAsChainRead(error)
  })

  requireSameSession(lockedSince)
  await requireActiveTarget(record, network)

  return result
}

function startMarketBase(
  key: string,
  startedGeneration: number,
  record: WalletRecord,
  network: WalletNetwork,
): Promise<MarketListingBase> {
  const promise = (async (): Promise<MarketListingBase> => {
    const [{ endpoints, esplora }, addresses, snapshot, state] = await Promise.all([
      chainClients(network),
      walletAddresses(record, networks[network]),
      readStorage<WalletSnapshot>('session', sessionKeys.snapshot(record.id, network)),
      loadWalletState(),
    ])
    const accountState = accountStateFor(state, record.id, network)
    const ordinalsAddress = primaryOrdinalsAddress(addresses, accountState).address
    const [used, ordinalsUtxos, rawTip] = await Promise.all([
      discoverUsedIndexes(addresses, accountState, esplora),
      esplora.addressUtxos(ordinalsAddress),
      esplora.tip(network),
    ]).catch((error: unknown) => {
      throw syncError(error, endpoints)
    })

    if (syncGeneration() === startedGeneration) {
      await recordUsedIndexes(record.id, network, used)
    }

    const base: MarketListingBase = {
      ...chainTipOf(rawTip),
      ordinalsAddress,
      ordinalsUtxos,
      snapshot,
    }

    if (syncGeneration() === startedGeneration) {
      marketBaseCache = {
        key,
        generation: startedGeneration,
        readAt: Date.now(),
        base,
      }
    }

    return base
  })()

  marketBaseInFlight = { key, generation: startedGeneration, promise }
  promise.then(
    () => {
      if (marketBaseInFlight?.promise === promise) marketBaseInFlight = null
    },
    () => {
      if (marketBaseInFlight?.promise === promise) marketBaseInFlight = null
    },
  )

  return promise
}

// A market listing spends only coins at the current protected address and checks that its quoted
// payout addresses remain unused, so when no full sync is warm it scans used indexes, reads the
// protected address's coins and reads the tip in one parallel round-trip instead of paging history
// or querying ord for unrelated wallet coins.
export async function warmMarketListingSync(
  record: WalletRecord,
  network: WalletNetwork,
  maximumAgeMilliseconds: number,
): Promise<SyncResult | MarketListingBase> {
  const lockedSince = watchForLock()
  const warm = warmSyncResult(record.id, network, maximumAgeMilliseconds)

  if (warm) {
    requireSameSession(lockedSince)
    return warm
  }

  const state = await loadWalletState()
  const accountState = accountStateFor(state, record.id, network)

  if (!accountState.scanned || record.kind !== 'mnemonic') {
    return siteSync(record, network, maximumAgeMilliseconds)
  }

  const key = accountStateKey(record.id, network)
  const startedGeneration = syncGeneration()

  if (
    marketBaseCache &&
    marketBaseCache.key === key &&
    marketBaseCache.generation === startedGeneration &&
    Date.now() - marketBaseCache.readAt < maximumAgeMilliseconds
  ) {
    requireSameSession(lockedSince)
    await requireActiveTarget(record, network)
    return marketBaseCache.base
  }

  const running =
    marketBaseInFlight &&
    marketBaseInFlight.key === key &&
    marketBaseInFlight.generation === startedGeneration
      ? marketBaseInFlight.promise
      : startMarketBase(key, startedGeneration, record, network)

  const base = await running.catch((error: unknown) => {
    if (error instanceof LockedError || lockedSince()) throw new LockedError()
    return rethrowAsChainRead(error)
  })

  requireSameSession(lockedSince)
  await requireActiveTarget(record, network)

  return base
}

export async function completeMarketListingSync(
  record: WalletRecord,
  network: WalletNetwork,
  ordinals: WalletAddress,
  base: MarketListingBase,
  rootOutpoints: readonly string[],
  previousOutputs: ReadonlyMap<string, PreviousOutput>,
): Promise<{
  utxos: WalletUtxo[]
  tipHeight: number
  tipMedianTime: number
  snapshot: WalletSnapshot | null
}> {
  const lockedSince = watchForLock()
  const bitcoinNetwork = networks[network]
  const rootSet = new Set(rootOutpoints)

  const readCoins = async () => {
    const { endpoints, esplora } = await chainClients(network)
    const coinbases = coinbaseMapFor(endpoints.esploraUrl)

    try {
      const ordinalsUtxos =
        base.ordinalsAddress === ordinals.address
          ? base.ordinalsUtxos
          : await esplora.addressUtxos(ordinals.address)
      const allOutpoints = new Set(ordinalsUtxos.map(outpointOf))
      const pending = await releaseReplacedSpends(
        { walletId: record.id, network },
        allOutpoints,
        async (txid) => (await esplora.transaction(txid)) !== null,
      )
      const matched = ordinalsUtxos.filter((utxo) => {
        const point = outpointOf(utxo)
        return rootSet.has(point) && !pending.has(point)
      })
      const immatureTxids = [
        ...new Set(
          matched.flatMap((utxo) => {
            if (
              utxo.blockHeight === null ||
              utxo.blockHash === null ||
              confirmationsAt(utxo.blockHeight, base.tipHeight) >= coinbaseMaturity
            ) {
              return []
            }
            const knownCoinbase = coinbases.get(utxo.txid)
            return knownCoinbase?.blockHash === utxo.blockHash ? [] : [utxo.txid]
          }),
        ),
      ]
      const fetchedTransactions = await Promise.all(
        immatureTxids.map(async (txid) => [txid, await esplora.transaction(txid)] as const),
      )
      const coinbaseByTxid = new Map(
        fetchedTransactions.map(([txid, transaction]) => [txid, transaction?.isCoinbase === true]),
      )
      for (const utxo of matched) {
        const isCoinbase = coinbaseByTxid.get(utxo.txid)
        if (isCoinbase !== undefined && utxo.blockHash) {
          coinbases.set(utxo.txid, { blockHash: utxo.blockHash, isCoinbase })
        }
      }

      const unconfirmedAssets: CoinAssets = { indexed: false, inscriptions: [] }
      const utxos = matched.map((utxo) => {
        const point = outpointOf(utxo)
        const root = previousOutputs.get(point)
        const assets: CoinAssets =
          utxo.blockHeight !== null && root && root.inscriptions !== null && !root.unconfirmed
            ? {
                indexed: true,
                inscriptions: root.inscriptions,
                ...(root.hasRunes !== undefined ? { hasRunes: root.hasRunes } : {}),
              }
            : unconfirmedAssets
        const knownCoinbase =
          utxo.blockHash !== null && coinbases.get(utxo.txid)?.blockHash === utxo.blockHash
            ? coinbases.get(utxo.txid)?.isCoinbase
            : undefined
        const isCoinbase = coinbaseByTxid.get(utxo.txid) ?? knownCoinbase ?? false

        return walletCoin(
          utxo,
          ordinals,
          assets,
          {
            confirmations: coinConfirmations(utxo, base.tipHeight, isCoinbase),
            lockStartTime: null,
          },
          bitcoinNetwork,
        )
      })

      return {
        utxos,
        tipHeight: base.tipHeight,
        tipMedianTime: base.tipMedianTime,
        snapshot: base.snapshot,
      }
    } catch (error) {
      throw syncError(error, endpoints)
    }
  }

  const result = await readCoins().catch((error: unknown) => {
    if (error instanceof LockedError || lockedSince()) throw new LockedError()
    return rethrowAsChainRead(error)
  })

  requireSameSession(lockedSince)
  await requireActiveTarget(record, network)

  return result
}
