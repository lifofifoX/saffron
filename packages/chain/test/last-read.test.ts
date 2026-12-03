import { afterEach, describe, expect, it } from 'vitest'
import { type EsploraTransaction, type Fetcher, historyLength } from '../src'
import {
  address,
  asked,
  chainPageAfter,
  chainTop,
  esploraOf,
  expectPagedHistories,
  fakeElectrs,
  firstPage,
  historyOf,
  pageAfter,
  type RawTransaction,
  rawTransaction,
  txidOf,
  txids,
} from './fake-electrs'

afterEach(expectPagedHistories)

function readOf(history: RawTransaction[], lastRead: readonly EsploraTransaction[] = []) {
  return esploraOf(fakeElectrs(history)).addressTransactions(address, lastRead)
}

// The requests a read sends, and what it lists.
async function reread(history: RawTransaction[], lastRead: readonly EsploraTransaction[]) {
  const start = asked.length
  const transactions = await readOf(history, lastRead)

  return { requests: asked.slice(start), transactions }
}

describe('a read handed the last read', () => {
  it(`asks for one page after a new block, and lists the newest ${historyLength}`, async () => {
    const history = historyOf(0, 60)
    const lastRead = await readOf(history)

    history.unshift(rawTransaction(61, 501))

    const { requests, transactions } = await reread(history, lastRead)

    expect(requests).toEqual([firstPage])
    expect(txids(transactions)).toEqual(txids(history.slice(0, historyLength)))
  })

  it("asks for one page when the first page's last transaction is in the last read's chain run", async () => {
    const history = historyOf(2, 60)
    const lastRead = await readOf(history)

    history.splice(2, 0, rawTransaction(1_002, null))

    const { requests, transactions } = await reread(history, lastRead)

    expect(requests).toEqual([firstPage])
    expect(txids(transactions)).toEqual(txids(history.slice(0, historyLength)))
  })

  it("asks for the mempool's five, the empty page and the chain's top, then takes the rest", async () => {
    const history = historyOf(0, 60)
    const lastRead = await readOf(history)

    history.unshift(...historyOf(5, 0))

    const { requests, transactions } = await reread(history, lastRead)

    expect(requests).toEqual([firstPage, pageAfter(1_004), chainTop])
    expect(txids(transactions)).toEqual(txids(history.slice(0, historyLength)))
  })

  it("never takes the last read's unconfirmed transactions", async () => {
    const history = historyOf(7, 60)
    const lastRead = await readOf(history)

    history.splice(6, 1, rawTransaction(1_100, null))

    const { requests, transactions } = await reread(history, lastRead)

    expect(requests).toEqual([firstPage, pageAfter(1_004)])
    expect(txids(transactions)).toEqual(txids(history.slice(0, historyLength)))
    expect(txids(transactions)).not.toContain(txidOf(1_006))
  })

  it('reads on from the end of a last read the history has outgrown', async () => {
    const history = historyOf(0, 8)
    const lastRead = await readOf(history)

    history.unshift(rawTransaction(9, 501))

    const { requests, transactions } = await reread(history, lastRead)

    expect(requests).toEqual([firstPage, chainPageAfter(8)])
    expect(txids(transactions)).toEqual(txids(history))
  })

  it('reads on to the end from a last read cut short', async () => {
    const history = historyOf(0, 30)
    const lastRead = (await readOf(history)).slice(0, 7)
    const { requests, transactions } = await reread(history, lastRead)

    expect(requests).toEqual([firstPage, ...[7, 12, 17, 22, 27].map(chainPageAfter)])
    expect(txids(transactions)).toEqual(txids(history))
  })

  it('takes nothing after a transaction the last read listed in another block', async () => {
    const history = historyOf(0, 60)
    const lastRead = (await readOf(history)).map((transaction) => ({
      ...transaction,
      blockHash: 'cc'.repeat(32),
    }))
    const { requests, transactions } = await reread(history, lastRead)

    expect(requests).toEqual([
      firstPage,
      ...[5, 10, 15, 20, 25, 30, 35, 40, 45].map(chainPageAfter),
    ])
    expect(txids(transactions)).toEqual(txids(history.slice(0, historyLength)))
  })

  it('takes nothing after a page shorter than five', async () => {
    const history = historyOf(1, 10)
    const lastRead = await readOf(historyOf(0, 10))
    const served = fakeElectrs(history)
    // Electrs leaves out a transaction whose previous output it can't find.
    const cutting: Fetcher = async (url, init) => {
      const page = (await (await served(url, init)).json()) as { txid: string }[]

      return Response.json(page.filter(({ txid }) => txid !== txidOf(1_000)))
    }
    const start = asked.length
    const transactions = await esploraOf(cutting).addressTransactions(address, lastRead)

    expect(asked.slice(start)).toEqual([firstPage])
    expect(txids(transactions)).toEqual([1, 2, 3, 4].map(txidOf))
  })
})
