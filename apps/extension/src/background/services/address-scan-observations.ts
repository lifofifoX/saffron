import { type EsploraTransaction, historyLength } from '@saffron/chain'
import {
  type AddressScanRange,
  addressOrNull,
  type BitcoinNetwork,
  gapLimit,
  lastScannedIndex,
  type OutputType,
  outputTypeOf,
  type UsedIndexes,
} from '@saffron/core'
import type { SeedScanChain } from '../../shared/wallet-types'
import { type AddressHistory, historyMatchesStats } from './address-history'
import { completeFrom, listsWhole } from './snapshot'
import type { WalletAddresses } from './wallet-addresses'

type LaneIndex = { chain: SeedScanChain; index: number }
type GapRange = AddressScanRange & { chain: SeedScanChain }
type SparseLookup = {
  key: string
  contains: (position: LaneIndex) => boolean
  match: (unchecked: string[], checked: Map<string, LaneIndex>) => Promise<void>
}

let cachedGaps:
  | {
      key: string
      ranges: (GapRange & { next: number; outputType: OutputType })[]
      byAddress: Map<string, LaneIndex>
    }
  | undefined

// Leave the service worker available for other wallet requests during lengthy key derivations.
const derivationSliceMilliseconds = 16

function skippedGaps(
  scope: string,
  addresses: WalletAddresses,
  used: UsedIndexes,
  reservedChangeIndex: number,
) {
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
  return ranges.length ? { key: JSON.stringify([scope, ranges]), ranges } : undefined
}

// Previously recovered addresses can leave holes between discovery windows. Keep a local index of
// just those holes to recognize payments and spends in a transaction already read.
export function routineObservations(
  scope: string,
  network: BitcoinNetwork,
  addresses: WalletAddresses,
  used: UsedIndexes,
  reservedChangeIndex: number,
  histories: Iterable<Pick<AddressHistory, 'checkedGaps' | 'transactions'>>,
): AddressScanObservations | undefined {
  const gaps = skippedGaps(scope, addresses, used, reservedChangeIndex)
  if (!gaps) return
  const { key, ranges } = gaps
  const addressAt = (chain: SeedScanChain, index: number) =>
    chain === 'ordinals' ? addresses.ordinals(index) : addresses.payment(chain, index)
  if (cachedGaps?.key !== key) {
    cachedGaps = {
      key,
      ranges: ranges.map((range) => ({
        ...range,
        next: range.start,
        outputType: outputTypeOf(addressAt(range.chain, 0).spend),
      })),
      byAddress: new Map(),
    }
  }
  const cache = cachedGaps
  // Each marked history has already ruled out its inputs and outputs in these exact gaps.
  const ruledOut = new Set<string>()
  for (const history of histories) {
    if (history.checkedGaps !== key) continue
    for (const { inputs, outputs } of history.transactions) {
      for (const { address } of [...inputs, ...outputs]) {
        if (address !== null) ruledOut.add(address)
      }
    }
  }
  const observed = new AddressScanObservations(undefined, {
    key,
    contains: ({ chain, index }) =>
      ranges.some((range) => range.chain === chain && index >= range.start && index <= range.end),
    async match(unchecked, checked) {
      const pending = new Map<OutputType, Set<string>>()
      for (const address of unchecked) {
        if (cache.byAddress.has(address) || ruledOut.has(address)) continue
        const parsed = addressOrNull(address, network)
        if (!parsed) continue
        const targets = pending.get(parsed.outputType) ?? new Set<string>()
        targets.add(address)
        pending.set(parsed.outputType, targets)
      }
      let sliceStarted = performance.now()
      for (const range of cache.ranges) {
        const targets = pending.get(range.outputType)
        while (targets?.size && range.next <= range.end) {
          const index = range.next
          const address = addressAt(range.chain, index).address
          cache.byAddress.set(address, { chain: range.chain, index })
          range.next++
          targets.delete(address)
          if (performance.now() - sliceStarted >= derivationSliceMilliseconds) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0))
            sliceStarted = performance.now()
          }
        }
      }
      for (const address of unchecked) {
        const position = cache.byAddress.get(address)
        if (position) checked.set(address, position)
      }
    },
  })
  for (const chain of ['receive', 'change', 'ordinals'] as const) {
    for (const index of used[chain])
      observed.recordChecked(chain, index, addressAt(chain, index).address)
  }
  return observed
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

  // Manual discovery covered the full prefix. A routine read may certify the gaps it searched
  // only when its final used indexes leave those exact same gaps.
  checkedGaps(
    scope: string,
    addresses: WalletAddresses,
    used: UsedIndexes,
    reservedChangeIndex: number,
  ): string | undefined {
    const key = skippedGaps(scope, addresses, used, reservedChangeIndex)?.key
    return this.manual || key === this.skipped?.key ? key : undefined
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

  async usedIndexes(): Promise<UsedIndexes> {
    if (this.skipped) {
      const unchecked = [...this.byAddress.keys()].filter((address) => !this.checked.has(address))
      await this.skipped.match(unchecked, this.checked)
    }
    const used: Record<SeedScanChain, number[]> = { receive: [], change: [], ordinals: [] }
    for (const address of this.byAddress.keys()) {
      const checked = this.checked.get(address)
      if (checked) used[checked.chain].push(checked.index)
    }
    return used
  }

  agreesWith(history: AddressHistory): boolean {
    if (this.skipped) {
      const position = this.checked.get(history.walletAddress.address)
      if (!position || !this.skipped.contains(position)) return true
    }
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
