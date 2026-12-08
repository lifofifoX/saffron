import { type EsploraTransaction, historyLength } from '@saffron/chain'
import type { UsedIndexes } from '@saffron/core'
import type { SeedScanChain } from '../../shared/wallet-types'
import { type AddressHistory, historyMatchesStats } from './address-history'
import { completeFrom, listsWhole } from './snapshot'

// Transactions seen during a manual scan, kept until its discovery and per-address reads agree.
export class AddressScanObservations {
  readonly spentOutpoints: Set<string>
  private readonly byAddress = new Map<string, Map<string, number | null>>()
  private readonly checked: Map<string, { chain: SeedScanChain; index: number }>

  constructor(previous?: AddressScanObservations) {
    this.spentOutpoints = new Set(previous?.spentOutpoints)
    this.checked = new Map(previous?.checked)
    for (const [address, transactions] of previous?.byAddress ?? []) {
      this.byAddress.set(address, new Map(transactions))
    }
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
      const checked = this.checked.get(address)
      if (checked) used[checked.chain].push(checked.index)
    }
    return used
  }

  agreesWith(history: AddressHistory): boolean {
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
