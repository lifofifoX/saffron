import { addressBatchSize, type EsploraClient } from '@saffron/chain'
import {
  gapLimit,
  lastReachableUsedIndex,
  lastScannedIndex,
  maximumAddressIndex,
  scanAddressChain,
  type UsedIndexes,
} from '@saffron/core'
import type { WalletNetwork } from '../../shared/wallet-types'
import { storedUsedIndexes } from '../state/address-indexes'
import type { AccountState } from '../state/wallet-state'
import { type ProtectedWindowProof, updateAddresses } from './shown-address'
import { ownAddressesAtIndexes, type WalletAddress, type WalletAddresses } from './wallet-addresses'

type LaneScan = {
  known: readonly number[]
  handedOut?: number // the highest index handed out, even if a scan has yet to find it used
  addressAt: (index: number) => WalletAddress
}

export type AddressScanObservations = { usedAddresses: Set<string>; spentOutpoints: Set<string> }

// Each chain is scanned for addresses not yet known to be used, up to a full gap
// of unused addresses past the last used one, and on the receive chain past the last one handed
// out, where a payout may be reserved past the gap. Used indexes only ever grow. A lane of one
// ordinals address has no chain to scan.
export async function discoverUsedIndexes(
  addresses: WalletAddresses,
  accountState: AccountState,
  esplora: EsploraClient,
  observed?: AddressScanObservations,
): Promise<UsedIndexes> {
  if (addresses.layout === 'single-address') return { receive: [], change: [], ordinals: [] }

  async function usedAmong(batch: string[]): Promise<Set<string>> {
    const used = await esplora.usedAddresses(batch, observed?.spentOutpoints)
    if (observed) {
      for (const address of used) observed.usedAddresses.add(address)
    }
    return used
  }

  const stored = storedUsedIndexes(accountState)
  const { handedOutReceive } = stored
  const lanes: { receive: LaneScan; change: LaneScan; ordinals: LaneScan | null } = {
    receive: {
      known: stored.receive,
      handedOut: handedOutReceive,
      addressAt: (index) => addresses.payment('receive', index),
    },
    change: {
      known: stored.change,
      addressAt: (index) => addresses.payment('change', index),
    },
    ordinals: addresses.ordinalsChain
      ? { known: stored.ordinals, addressAt: addresses.ordinals }
      : null,
  }
  const scan = async ({ known, handedOut = -1, addressAt }: LaneScan, firstIndex = 0) =>
    unionIndexes(
      known,
      await scanAddressChain({
        gapLimit,
        maximumAddressIndex,
        usedIndexes: known,
        firstIndex,
        handedOutIndex: handedOut,
        addressesAt: (indexes) => indexes.map((index) => addressAt(index).address),
        usedAmong,
      }),
    )

  // Once a sync has scanned the account, few of the lanes' unused addresses are used by the next
  // one, so one request asks about all their windows. It checked each lane's whole window, so a lane
  // goes on from the index past it, which asks nothing unless an address found used widened the
  // window. A first scan may be of a restored wallet that used many, and a request answers a page
  // of what it found, so each lane pages through its own, all of them at once.
  const initialWindows = accountState.scanned ? initialLaneWindows(lanes) : null

  if (initialWindows) {
    const used = await usedAmong(initialWindows.allAddresses)
    const finish = (lane: LaneScan, entries: { index: number; address: string }[]) => {
      const found = entries.filter(({ address }) => used.has(address)).map(({ index }) => index)

      return scan(
        { ...lane, known: unionIndexes(lane.known, found) },
        lastScannedIndex(lane.known, gapLimit, lane.handedOut) + 1,
      )
    }
    const [receive, change, ordinals] = await Promise.all([
      finish(lanes.receive, initialWindows.receive),
      finish(lanes.change, initialWindows.change),
      lanes.ordinals ? finish(lanes.ordinals, initialWindows.ordinals) : [],
    ])

    return { receive, change, ordinals, handedOutReceive }
  }

  const [receive, change, ordinals] = await Promise.all([
    scan(lanes.receive),
    scan(lanes.change),
    lanes.ordinals ? scan(lanes.ordinals) : [],
  ])

  return { receive, change, ordinals, handedOutReceive }
}

// The lanes' windows are sized by their indexes before any address is resolved, so windows too
// wide for one request resolve their addresses once, in each lane's own scan.
function initialLaneWindows(lanes: {
  receive: LaneScan
  change: LaneScan
  ordinals: LaneScan | null
}) {
  const receive = unusedIndexes(lanes.receive)
  const change = unusedIndexes(lanes.change)
  const ordinals = lanes.ordinals ? unusedIndexes(lanes.ordinals) : []

  if (!receive || !change || !ordinals) return null

  const count = receive.length + change.length + ordinals.length

  if (count === 0 || count > addressBatchSize) return null

  const windows = {
    receive: windowOf(lanes.receive, receive),
    change: windowOf(lanes.change, change),
    ordinals: lanes.ordinals ? windowOf(lanes.ordinals, ordinals) : [],
  }
  const allAddresses = [...windows.receive, ...windows.change, ...windows.ordinals].map(
    ({ address }) => address,
  )

  return { ...windows, allAddresses }
}

// The indexes of a lane's window not known to be used. Null of a window past the highest index
// a scan reaches, which the lane's own scan refuses.
function unusedIndexes({ known, handedOut }: LaneScan): number[] | null {
  const endIndex = lastScannedIndex(known, gapLimit, handedOut)

  if (endIndex > maximumAddressIndex) return null

  const knownSet = new Set(known)
  const indexes: number[] = []

  for (let index = 0; index <= endIndex; index += 1) {
    if (!knownSet.has(index)) indexes.push(index)
  }

  return indexes
}

function windowOf(
  { addressAt }: LaneScan,
  indexes: readonly number[],
): { index: number; address: string }[] {
  return indexes.map((index) => ({ index, address: addressAt(index).address }))
}

// Reviews include payouts reserved since the last sync.
export function ownAddressesForAccount(addresses: WalletAddresses, account: AccountState) {
  return ownAddressesAtIndexes(addresses, storedUsedIndexes(account))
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
    const scannedReceiveThrough =
      used.handedOutReceive === undefined
        ? current.scannedReceiveThrough
        : Math.max(
            current.scannedReceiveThrough,
            lastScannedIndex(used.receive, gapLimit, used.handedOutReceive),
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
