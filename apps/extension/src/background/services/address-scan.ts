import {
  type AddressScanRange,
  chainIndex,
  gapLimit,
  lastIssuableIndex,
  lastScannedIndex,
  maximumAddressIndex,
  networks,
  nextAddressScanRange,
  ordinalsAccountPath,
  paymentAccountPath,
  type WalletUtxo,
} from '@saffron/core'
import { buildNetwork, endpointsFor } from '../../config/network'
import { addressScanRanges } from '../../shared/address-scan-ranges'
import type {
  AddressScanRequest,
  AddressScanResult,
  AddressScanState,
  ChainScanState,
  SeedScanChain,
  WalletNetwork,
  WalletSnapshot,
} from '../../shared/wallet-types'
import { storedUsedIndexes } from '../state/address-indexes'
import {
  readAddressScanCursor,
  type ScanCursor,
  saveAddressScanCursor,
} from '../state/address-scan-store'
import { loadWalletState } from '../state/state-store'
import {
  type AccountState,
  accountStateFor,
  accountStateKey,
  type MnemonicWalletRecord,
  type WalletRecord,
} from '../state/wallet-state'
import { AddressScanObservations } from './address-scan-observations'
import { chainClients } from './chain-clients'
import { derivationPause } from './derivation-slice'
import { onEndpointsChanged } from './endpoints'
import { onLock, watchForLock } from './session'
import { loadSettings } from './settings'
import { otherWalletMessage, protectedReadGuard, syncActiveWalletWithUsed, syncError } from './sync'
import { type WalletAddresses, walletAddresses } from './wallet-addresses'
import { onWalletRemoved, requireActiveWalletState } from './wallets'

type RunningScan = {
  generation: number
  recheckFrom: number | null
  result: Promise<AddressScanResult>
}

const scanChains: readonly SeedScanChain[] = ['receive', 'change', 'ordinals']

export const seedWalletOnlyMessage = 'Only recovery-phrase wallets can scan additional addresses.'
export const syncBeforeScanMessage = 'Finish the initial sync before scanning additional addresses.'
export const scanLimitReachedMessage = 'Every path has been scanned to the address limit.'

const inFlight = new Map<string, RunningScan>()
let scanGeneration = 0

function resetInFlightScans(): void {
  scanGeneration += 1
  inFlight.clear()
}

onLock(resetInFlightScans)
onWalletRemoved(resetInFlightScans)
onEndpointsChanged(resetInFlightScans)

export async function activeAddressScanState(): Promise<AddressScanState> {
  const [{ record, state }, settings] = await Promise.all([
    requireActiveWalletState(),
    loadSettings(),
  ])
  const seed = requireSeedWallet(record)
  const network = buildNetwork()
  const { esploraUrl } = endpointsFor(settings, network)
  const cursor = await readAddressScanCursor(cursorKey(seed.id, network, esploraUrl))

  return buildScanState(network, accountStateFor(state, seed.id, network), cursor)
}

// Checks the next batch on each path or rechecks an earlier batch without advancing its cursor.
// Newly used indexes are kept only once the full follow-up sync succeeds.
export async function scanMoreActiveAddresses(
  request: AddressScanRequest = null,
): Promise<AddressScanResult> {
  const lockedSince = watchForLock()
  const requireCurrent = protectedReadGuard(lockedSince)
  const [{ record }, settings] = await Promise.all([requireActiveWalletState(), loadSettings()])
  const seed = requireSeedWallet(record)
  const network = buildNetwork()
  const { esploraUrl } = endpointsFor(settings, network)
  const key = cursorKey(seed.id, network, esploraUrl)
  const recheckFrom = request === null ? null : request.recheckFrom
  const running = inFlight.get(key)
  if (running?.generation === scanGeneration && running.recheckFrom !== recheckFrom) {
    throw new Error('Another address batch is already being scanned.')
  }
  const current =
    running?.generation === scanGeneration
      ? running
      : startScan(key, seed, network, recheckFrom, lockedSince, requireCurrent)
  const result = await current.result

  requireCurrent()

  const { record: activeNow } = await requireActiveWalletState()

  if (activeNow.id !== seed.id) throw new Error(otherWalletMessage)

  return result
}

function startScan(
  key: string,
  record: MnemonicWalletRecord,
  network: WalletNetwork,
  recheckFrom: number | null,
  lockedSince: () => boolean,
  requireCurrent: () => void,
): RunningScan {
  const started: RunningScan = {
    generation: scanGeneration,
    recheckFrom,
    result: runScan(key, record, network, recheckFrom, lockedSince, requireCurrent),
  }

  inFlight.set(key, started)
  started.result
    .finally(() => {
      if (inFlight.get(key) === started) inFlight.delete(key)
    })
    .catch(() => undefined)

  return started
}

async function runScan(
  key: string,
  record: MnemonicWalletRecord,
  network: WalletNetwork,
  recheckFrom: number | null,
  lockedSince: () => boolean,
  requireCurrent: () => void,
): Promise<AddressScanResult> {
  const [clients, state] = await Promise.all([chainClients(network), loadWalletState()])

  requireCurrent()

  if (state.activeWalletId !== record.id) throw new Error(otherWalletMessage)

  const accountState = accountStateFor(state, record.id, network)

  if (!accountState.scanned) throw new Error(syncBeforeScanMessage)

  const cursor = await readAddressScanCursor(key)
  const beforeState = buildScanState(network, accountState, cursor)
  const checked = addressScanRanges(beforeState, recheckFrom)

  if (!checked.receive && !checked.change && !checked.ordinals) {
    if (recheckFrom !== null) throw new Error('Choose a previously scanned index to recheck.')
    throw new Error(scanLimitReachedMessage)
  }

  const addresses = await walletAddresses(record, clients.network)
  const addressAt = (chain: SeedScanChain, index: number) =>
    chain === 'ordinals'
      ? addresses.ordinals(index).address
      : addresses.payment(chain, index).address
  const batch = (chain: SeedScanChain) =>
    entriesForRange(checked[chain], (index) => addressAt(chain, index))
  const batches = {
    receive: batch('receive'),
    change: batch('change'),
    ordinals: batch('ordinals'),
  }
  const allAddresses = [...batches.receive, ...batches.change, ...batches.ordinals].map(
    ({ address }) => address,
  )
  const observed = new AddressScanObservations()
  for (const chain of scanChains) {
    for (const { index, address } of batches[chain]) observed.recordChecked(chain, index, address)
  }
  // Check the tip alongside the bulk history query so a stale mainnet Esplora never advances the
  // manual scan cursor past recent transactions.
  const [usedAddresses] = await Promise.all([
    clients.esplora.usedAddresses(allAddresses, observed.observe),
    clients.esplora.tip(network),
  ]).catch((error: unknown) => {
    throw syncError(error, clients.endpoints)
  })

  requireCurrent()

  const { record: activeAfterRead, state: stateAfterRead } = await requireActiveWalletState()

  if (activeAfterRead.id !== record.id) throw new Error(otherWalletMessage)

  const batchFound: Record<SeedScanChain, number[]> = {
    receive: foundInBatch(batches.receive, usedAddresses),
    change: foundInBatch(batches.change, usedAddresses),
    ordinals: foundInBatch(batches.ordinals, usedAddresses),
  }
  const foundAny = scanChains.some((chain) => batchFound[chain].length > 0)

  let found: Record<SeedScanChain, number[]> = { receive: [], change: [], ordinals: [] }
  let holdings = { sats: 0n, inscriptions: 0, unindexedCoins: 0, ordinalsCoins: 0 }
  let snapshot: WalletSnapshot | null = null

  if (foundAny) {
    const beforeUsed = storedUsedIndexes(accountStateFor(stateAfterRead, record.id, network))
    // A transaction on any page can also touch an address from an earlier manual batch.
    // The seeded sync already derives the whole normal gap. Fill in only the older indexes past it.
    const pauseIfNeeded = derivationPause()
    for (const chain of scanChains) {
      const through = Math.min(cursor[chain] ?? -1, lastIssuableIndex)
      const normalThrough = lastScannedIndex(
        [...beforeUsed[chain], ...batchFound[chain]],
        gapLimit,
        chain === 'receive' ? beforeUsed.handedOutReceive : -1,
      )
      for (let index = normalThrough + 1; index <= through; index++) {
        observed.recordChecked(chain, index, addressAt(chain, index))
        const pause = pauseIfNeeded()
        if (pause) {
          await pause
          requireCurrent()
        }
      }
    }
    const syncResult = await syncActiveWalletWithUsed(
      record.id,
      network,
      { ...batchFound, observed },
      requireCurrent,
    )

    requireCurrent()

    found = {
      receive: newlyFound(beforeUsed.receive, syncResult.used.receive),
      change: newlyFound(beforeUsed.change, syncResult.used.change),
      ordinals: newlyFound(beforeUsed.ordinals, syncResult.used.ordinals),
    }

    holdings = summarizeFoundCoins(syncResult.addresses, found, syncResult.utxos)
    snapshot = syncResult.snapshot
  }

  if (recheckFrom === null) {
    await saveAddressScanCursor(key, advanceCursor(checked), lockedSince, requireCurrent)
  }
  requireCurrent()

  const [{ record: latestActive, state: latestState }, latestCursor] = await Promise.all([
    requireActiveWalletState(),
    readAddressScanCursor(key),
  ])

  if (latestActive.id !== record.id) throw new Error(otherWalletMessage)

  return {
    state: buildScanState(network, accountStateFor(latestState, record.id, network), latestCursor),
    checked,
    found,
    foundSats: holdings.sats.toString(),
    foundInscriptions: holdings.inscriptions,
    foundUnindexedCoins: holdings.unindexedCoins,
    foundOrdinalsCoins: holdings.ordinalsCoins,
    snapshot,
  }
}

function requireSeedWallet(record: WalletRecord): MnemonicWalletRecord {
  if (record.kind !== 'mnemonic') throw new Error(seedWalletOnlyMessage)

  return record
}

function cursorKey(walletId: string, network: WalletNetwork, esploraUrl: string): string {
  return `${accountStateKey(walletId, network)} ${esploraUrl}`
}

function advanceCursor(checked: Record<SeedScanChain, AddressScanRange | null>): ScanCursor {
  const advance: ScanCursor = {}

  for (const chain of scanChains) {
    const range = checked[chain]

    if (range) advance[chain] = range.end
  }

  return advance
}

function buildScanState(
  networkName: WalletNetwork,
  accountState: AccountState,
  cursor: ScanCursor,
): AddressScanState {
  const network = networks[networkName]
  const paymentPath = paymentAccountPath(network)
  const ordinalsPath = ordinalsAccountPath(network)
  const stored = storedUsedIndexes(accountState)
  // Older accounts kept no scan boundary. Their last sync checked a full gap past the
  // confirmed receive index, even if later site requests recorded other paid addresses.
  const receiveThrough = Math.max(
    accountState.scannedReceiveThrough,
    lastScannedIndex([accountState.confirmedReceiveIndex]),
  )

  return {
    network: networkName,
    scanned: accountState.scanned,
    batchSize: gapLimit,
    maximumIndex: lastIssuableIndex,
    chains: {
      receive: chainState(
        `${paymentPath}/${chainIndex('receive')}/*`,
        accountState.scanned,
        stored.receive,
        cursor.receive,
        receiveThrough,
      ),
      change: chainState(
        `${paymentPath}/${chainIndex('change')}/*`,
        accountState.scanned,
        stored.change,
        cursor.change,
      ),
      ordinals: chainState(
        `${ordinalsPath}/0/*`,
        accountState.scanned,
        stored.ordinals,
        cursor.ordinals,
      ),
    },
  }
}

function chainState(
  path: string,
  scanned: boolean,
  usedIndexes: readonly number[],
  extraScannedThrough: number | undefined,
  normalThrough = lastScannedIndex(usedIndexes),
): ChainScanState {
  if (!scanned) {
    return { path, scannedThrough: -1, next: null, usedCount: usedIndexes.length }
  }

  const scannedThrough = Math.max(
    Math.min(normalThrough, maximumAddressIndex),
    extraScannedThrough ?? -1,
  )

  return {
    path,
    scannedThrough,
    next: nextAddressScanRange(scannedThrough),
    usedCount: usedIndexes.length,
  }
}

function entriesForRange(
  range: AddressScanRange | null,
  addressAt: (index: number) => string,
): { index: number; address: string }[] {
  if (!range) return []

  const entries: { index: number; address: string }[] = []

  for (let index = range.start; index <= range.end; index += 1) {
    entries.push({ index, address: addressAt(index) })
  }

  return entries
}

function foundInBatch(
  entries: readonly { index: number; address: string }[],
  used: ReadonlySet<string>,
): number[] {
  return entries.filter(({ address }) => used.has(address)).map(({ index }) => index)
}

function newlyFound(before: readonly number[], after: readonly number[]): number[] {
  const known = new Set(before)

  return after.filter((index) => !known.has(index))
}

function summarizeFoundCoins(
  addresses: WalletAddresses,
  found: Record<SeedScanChain, readonly number[]>,
  utxos: readonly WalletUtxo[],
): { sats: bigint; inscriptions: number; unindexedCoins: number; ordinalsCoins: number } {
  const ordinalsAddresses = new Set(
    found.ordinals.map((index) => addresses.ordinals(index).address),
  )
  const allFoundAddresses = new Set([
    ...ordinalsAddresses,
    ...found.receive.map((index) => addresses.payment('receive', index).address),
    ...found.change.map((index) => addresses.payment('change', index).address),
  ])
  let sats = 0n
  let inscriptions = 0
  let unindexedCoins = 0
  let ordinalsCoins = 0

  for (const utxo of utxos) {
    if (!allFoundAddresses.has(utxo.address)) continue

    sats += utxo.value
    inscriptions += utxo.inscriptionCount
    if (!utxo.indexed) unindexedCoins += 1
    if (ordinalsAddresses.has(utxo.address)) ordinalsCoins += 1
  }

  return { sats, inscriptions, unindexedCoins, ordinalsCoins }
}
