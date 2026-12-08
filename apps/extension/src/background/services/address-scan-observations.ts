import { type EsploraTransaction, historyLength } from '@saffron/chain'
import { type AddressHistory, historyMatchesStats } from './address-history'
import { completeFrom, listsWhole } from './snapshot'

// What a manual scan's bulk pages saw, kept only until its per-address reads agree.
export class AddressScanObservations {
  readonly spentOutpoints: Set<string>
  private readonly byAddress = new Map<string, Map<string, number | null>>()

  constructor(previous?: AddressScanObservations) {
    this.spentOutpoints = new Set(previous?.spentOutpoints)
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

  includeUsedAddresses(batch: readonly string[], used: Set<string>): void {
    for (const address of batch) {
      if (this.byAddress.has(address)) used.add(address)
    }
  }

  agreesWith(history: AddressHistory): boolean {
    const observed = this.byAddress.get(history.walletAddress.address)
    if (!observed) return true
    if (history.transactions.length === 0 || !historyMatchesStats(history)) return false

    for (const coin of history.utxos) {
      if (coin.blockHeight === null && typeof observed.get(coin.txid) === 'number') return false
    }

    const listed = new Map(history.transactions.map(({ txid, blockHeight }) => [txid, blockHeight]))
    const wholeMempool = history.stats.mempool.transactionCount <= historyLength
    const wholeChain = listsWhole(history)
    const floor = completeFrom(history)
    for (const [txid, height] of observed) {
      const listedHeight = listed.get(txid)
      if (listedHeight !== undefined) {
        if (height !== null && listedHeight === null) return false
        continue
      }
      // A bounded read can cut a block in two, or fill with mempool transactions alone.
      const inRange = height === null ? wholeMempool : wholeChain || (floor > 0 && height >= floor)
      if (inRange) return false
    }
    return true
  }
}
