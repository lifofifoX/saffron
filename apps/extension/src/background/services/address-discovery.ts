import { addressBatchSize, type EsploraClient } from '@saffron/chain'
import {
  AddressScanWindow,
  gapLimit,
  highestIndex,
  lastReachableUsedIndex,
  maximumAddressIndex,
  type UsedIndexes,
} from '@saffron/core'
import type { SeedScanChain, WalletNetwork } from '../../shared/wallet-types'
import { storedUsedIndexes } from '../state/address-indexes'
import type { AccountState } from '../state/wallet-state'
import type { AddressScanObservations } from './address-scan-observations'
import { derivationPause } from './derivation-slice'
import { type ProtectedWindowProof, updateAddresses } from './shown-address'
import {
  type AddressTargets,
  ownAddressesAtIndexes,
  type WalletAddress,
  type WalletAddresses,
} from './wallet-addresses'

type LaneScan = {
  chain: SeedScanChain
  window: AddressScanWindow
  addressAt: (index: number) => WalletAddress
}

// Routine sync checks a gap after each used address, including isolated recovered ones, and
// continues to check the full prefix of receive addresses given out or reserved for payouts.
export async function discoverUsedIndexes(
  addresses: WalletAddresses,
  accountState: AccountState,
  esplora: EsploraClient,
  observed?: AddressScanObservations,
): Promise<UsedIndexes> {
  if (addresses.layout === 'single-address') return { receive: [], change: [], ordinals: [] }

  const stored = storedUsedIndexes(accountState)
  const { handedOutReceive } = stored
  const lane = (chain: SeedScanChain, addressAt: LaneScan['addressAt']): LaneScan => {
    const handedOut = chain === 'receive' ? handedOutReceive : -1
    const window = new AddressScanWindow({
      gapLimit,
      maximumAddressIndex,
      usedIndexes: stored[chain],
      // During explicit recovery the scan reconciles the entire prefix through its discoveries.
      handedOutIndex: observed?.manual
        ? Math.max(handedOut, highestIndex(stored[chain]))
        : handedOut,
    })
    return { chain, window, addressAt }
  }
  const receive = lane('receive', (index) => addresses.payment('receive', index))
  const change = lane('change', (index) => addresses.payment('change', index))
  const ordinals = addresses.ordinalsChain ? lane('ordinals', addresses.ordinals) : null
  change.window.check(0, accountState.reservedChangeIndex)
  for (const index of accountState.addedOrdinalsIndexes) ordinals?.window.check(index)

  const lanes = ordinals ? [receive, change, ordinals] : [receive, change]
  const nextBatches = () => lanes.map((lane) => ({ lane, indexes: lane.window.nextIndexes() }))
  async function query(batches: ReturnType<typeof nextBatches>) {
    const entries: { lane: LaneScan; index: number; address: string }[] = []
    const pauseIfNeeded = derivationPause()
    for (const { lane, indexes } of batches) {
      for (const index of indexes) {
        const address = lane.addressAt(index).address
        observed?.recordChecked(lane.chain, index, address)
        entries.push({ lane, index, address })
        const pause = pauseIfNeeded()
        if (pause) await pause
      }
    }
    const used = await esplora.usedAddresses(
      entries.map(({ address }) => address),
      observed?.observe,
    )
    for (const { lane, index, address } of entries) {
      if (used.has(address)) lane.window.addUsed(index)
    }
  }

  // A first restore scans each lane independently. After that, combine the first windows when
  // they fit in one request and let each lane go on as far as its payments open another gap.
  let batches = nextBatches()
  if (
    accountState.scanned &&
    batches.reduce((sum, { indexes }) => sum + indexes.length, 0) <= addressBatchSize
  ) {
    await query(batches)
    batches = nextBatches()
  }
  for (;;) {
    await Promise.all(
      batches.map(async ({ lane, indexes }) => {
        while (indexes.length > 0) {
          await query([{ lane, indexes }])
          indexes = lane.window.nextIndexes()
        }
      }),
    )
    // A later page can reveal a payment to an earlier batch or to an address in a skipped gap.
    if (!observed) break
    const found = await observed.usedIndexes()
    for (const lane of lanes) {
      for (const index of found[lane.chain]) lane.window.addUsed(index, observed.manual)
    }
    batches = nextBatches()
    if (batches.every(({ indexes }) => indexes.length === 0)) break
  }

  return {
    receive: receive.window.usedIndexes(),
    change: change.window.usedIndexes(),
    ordinals: ordinals?.window.usedIndexes() ?? [],
    handedOutReceive,
    scannedReceiveThrough: receive.window.checkedThrough(),
  }
}

// Reviews include payouts reserved since the last sync.
export function ownAddressesForAccount(
  addresses: WalletAddresses,
  account: AccountState,
  targets?: AddressTargets,
) {
  return ownAddressesAtIndexes(addresses, storedUsedIndexes(account), targets)
}

// Whether a scan found an address used that isn't among those known used: the ones the account's
// syncs found, or the ones a sync's own read showed used.
export function foundNewlyUsed(known: UsedIndexes, used: UsedIndexes): boolean {
  return (['receive', 'change', 'ordinals'] as const).some((chain) => {
    const knownIndexes = new Set(known[chain])

    return used[chain].some((index) => !knownIndexes.has(index))
  })
}

// The addresses a sync reads: the first ordinals address, used or not, and every used one.
export function usedWalletAddresses(
  addresses: WalletAddresses,
  used: UsedIndexes,
): WalletAddress[] {
  return [
    ...unionIndexes([0], used.ordinals).map((index) => addresses.ordinals(index)),
    ...used.receive.map((index) => addresses.payment('receive', index)),
    ...used.change.map((index) => addresses.payment('change', index)),
  ]
}

// A confirmed payment beyond a full gap is unreachable if a mempool payment in the gap drops.
export function lastConfirmedIndex(
  used: readonly number[],
  addressAt: (index: number) => WalletAddress,
  confirmed: ReadonlySet<string>,
): number {
  return lastReachableUsedIndex(used, (index) => confirmed.has(addressAt(index).address))
}

export async function recordUsedIndexes(
  walletId: string,
  network: WalletNetwork,
  used: UsedIndexes,
  confirmed?: { receive: number; ordinals: ProtectedWindowProof },
): Promise<void> {
  function record(current: AccountState): AccountState {
    const scannedReceiveThrough = Math.max(
      current.scannedReceiveThrough,
      used.scannedReceiveThrough ?? -1,
    )
    const confirmedReceiveIndex = confirmed?.receive ?? current.confirmedReceiveIndex
    const confirmedOrdinalsIndex = confirmed?.ordinals.index ?? current.confirmedOrdinalsIndex
    if (
      current.scanned &&
      scannedReceiveThrough === current.scannedReceiveThrough &&
      confirmedReceiveIndex === current.confirmedReceiveIndex &&
      confirmedOrdinalsIndex === current.confirmedOrdinalsIndex &&
      !foundNewlyUsed(storedUsedIndexes(current), used)
    ) {
      return current
    }

    return {
      ...current,
      scanned: true,
      scannedReceiveThrough,
      confirmedReceiveIndex,
      confirmedOrdinalsIndex,
      usedReceiveIndexes: unionIndexes(current.usedReceiveIndexes, used.receive),
      usedChangeIndexes: unionIndexes(current.usedChangeIndexes, used.change),
      usedOrdinalsIndexes: unionIndexes(current.usedOrdinalsIndexes, used.ordinals),
    }
  }
  await updateAddresses(walletId, network, record, confirmed?.ordinals)
}

// Receive indexes a read found paid, recorded without the scan a sync makes.
export async function recordPaidReceiveIndexes(
  walletId: string,
  network: WalletNetwork,
  indexes: readonly number[],
): Promise<void> {
  if (indexes.length === 0) return

  await updateAddresses(walletId, network, (current) => ({
    ...current,
    usedReceiveIndexes: unionIndexes(current.usedReceiveIndexes, indexes),
  }))
}

export function unionIndexes(first: readonly number[], second: readonly number[]): number[] {
  return [...new Set([...first, ...second])].sort((left, right) => left - right)
}
