import { type EsploraTransaction, historyLength } from '@saffron/chain'
import { type AddressScanRange, gapLimit, lastScannedIndex, type UsedIndexes } from '@saffron/core'
import type { SeedScanChain } from '../../shared/wallet-types'
import { type AddressHistory, historyMatchesStats } from './address-history'
import { completeFrom, listsWhole } from './snapshot'
import type { WalletAddresses } from './wallet-addresses'

type LaneIndex = { chain: SeedScanChain; index: number }
type GapRange = AddressScanRange & { chain: SeedScanChain }
type SparseLookup = (address: string) => LaneIndex | undefined

let cachedGaps: { key: string; addresses: Map<string, LaneIndex> } | undefined

// Previously recovered addresses can leave holes between discovery windows. Keep a local index of
// just those holes to recognize payments and spends in a transaction already read.
export function routineObservations(
  scope: string,
  addresses: WalletAddresses,
  used: UsedIndexes,
  reservedChangeIndex: number,
): AddressScanObservations | undefined {
  if (addresses.layout === 'single-address') return
  const ranges: GapRange[] = []
  for (const chain of ['receive', 'change', 'ordinals'] as const) {
    if (chain === 'ordinals' && !addresses.ordinalsChain) continue
    const handedOut = chain === 'receive' ? used.handedOutReceive : undefined
    let through = Math.max(
      lastScannedIndex([], gapLimit, handedOut),
      chain === 'change' ? reservedChangeIndex : -1,
    )
    for (const index of [...used[chain]].sort((a, b) => a - b)) {
      if (index > through + 1) ranges.push({ chain, start: through + 1, end: index - 1 })
      through = Math.max(through, lastScannedIndex([index]))
    }
  }
  if (ranges.length === 0) return

  const key = JSON.stringify([scope, ranges])
  const lookup = (address: string) => {
    if (cachedGaps?.key !== key) {
      const byAddress = new Map<string, LaneIndex>()
      for (const { chain, start, end } of ranges) {
        for (let index = start; index <= end; index++) {
          const walletAddress =
            chain === 'ordinals' ? addresses.ordinals(index) : addresses.payment(chain, index)
          byAddress.set(walletAddress.address, { chain, index })
        }
      }
      cachedGaps = { key, addresses: byAddress }
    }
    return cachedGaps.addresses.get(address)
  }
  return new AddressScanObservations(undefined, lookup)
}

// Transactions seen during a scan, kept until its discovery and per-address reads agree.
export class AddressScanObservations {
  readonly spentOutpoints: Set<string>
  private readonly byAddress = new Map<string, Map<string, number | null>>()
  private readonly checked: Map<string, LaneIndex>
  private readonly skipped: SparseLookup | undefined

  constructor(previous?: AddressScanObservations, skipped?: SparseLookup) {
    this.skipped = previous?.skipped ?? skipped
    this.spentOutpoints = new Set(previous?.spentOutpoints)
    this.checked = new Map(previous?.checked)
    for (const [address, transactions] of previous?.byAddress ?? []) {
      this.byAddress.set(address, new Map(transactions))
    }
  }

  get manual(): boolean {
    return this.skipped === undefined
  }

  observe = ({ txid, blockHeight, inputs, outputs }: EsploraTransaction): void => {
    for (const { outpoint } of inputs) {
      if (outpoint !== null) this.spentOutpoints.add(outpoint)
    }
    for (const { address } of [...inputs, ...outputs]) {
      if (address === null) continue
      let transactions = this.byAddress.get(address)
      if (!transactions) {
        transactions = new Map()
        this.byAddress.set(address, transactions)
      }
      if (blockHeight !== null || !transactions.has(txid)) transactions.set(txid, blockHeight)
    }
  }

  recordChecked(chain: SeedScanChain, index: number, address: string): void {
    this.checked.set(address, { chain, index })
  }

  usedIndexes(): UsedIndexes {
    const used: Record<SeedScanChain, number[]> = { receive: [], change: [], ordinals: [] }
    for (const address of this.byAddress.keys()) {
      const checked = this.checked.get(address) ?? this.skipped?.(address)
      if (checked) used[checked.chain].push(checked.index)
    }
    return used
  }

  agreesWith(history: AddressHistory): boolean {
    if (this.skipped && !this.skipped(history.walletAddress.address)) return true
    const observed = this.byAddress.get(history.walletAddress.address)
    if (observed && (history.transactions.length === 0 || !historyMatchesStats(history))) {
      return false
    }

    const listed = new Map(
      history.transactions.map((transaction) => [transaction.txid, transaction]),
    )
    const wholeMempool = history.stats.mempool.transactionCount <= historyLength
    const wholeChain = listsWhole(history)
    const floor = completeFrom(history)
    // A bounded read can cut a block in two, or fill with mempool transactions alone.
    const inRange = (height: number | null) =>
      height === null ? wholeMempool : wholeChain || (floor > 0 && height >= floor)

    for (const coin of history.utxos) {
      const funding = listed.get(coin.txid)
      if (funding) {
        if (funding.blockHeight !== coin.blockHeight || funding.blockHash !== coin.blockHash) {
          return false
        }
      } else if (inRange(coin.blockHeight)) {
        return false
      }
      if (coin.blockHeight === null && typeof observed?.get(coin.txid) === 'number') return false
    }
    for (const [txid, height] of observed ?? []) {
      const funding = listed.get(txid)
      if (!funding && inRange(height)) return false
      if (height !== null && funding?.blockHeight === null) return false
    }
    return true
  }
}
