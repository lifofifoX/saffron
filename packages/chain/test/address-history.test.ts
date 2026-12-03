import { afterEach, describe, expect, it } from 'vitest'
import { checkEndpointHealth, historyLength, historyPageSize } from '../src'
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
  rawTransaction,
  txidOf,
  txids,
} from './fake-electrs'

afterEach(expectPagedHistories)

describe('address history', () => {
  it('reads a history of 12 five at a time and lists it whole, in order', async () => {
    const history = historyOf(2, 10)
    const transactions = await esploraOf(fakeElectrs(history)).addressTransactions(address)

    expect(asked).toEqual([firstPage, chainPageAfter(3), chainPageAfter(8)])
    expect(txids(transactions)).toEqual(txids(history))
  })

  it(`lists the newest ${historyLength} of a longer history`, async () => {
    const history = historyOf(0, 60)
    const transactions = await esploraOf(fakeElectrs(history)).addressTransactions(address)

    expect(txids(transactions)).toEqual(txids(history.slice(0, historyLength)))
    expect(asked).toHaveLength(historyLength / historyPageSize)
  })

  it("asks for the chain's from the top after the mempool's last transaction", async () => {
    const history = historyOf(5, 7)
    const transactions = await esploraOf(fakeElectrs(history)).addressTransactions(address)

    expect(asked).toEqual([firstPage, pageAfter(1_004), chainTop, chainPageAfter(5)])
    expect(txids(transactions)).toEqual(txids(history))
  })

  it('lists a transaction that confirms between two pages once, where the chain lists it', async () => {
    const history = historyOf(5, 7)
    const esplora = esploraOf(
      fakeElectrs(history, () => {
        if (asked.length === 1) history[1] = rawTransaction(1_001, 501)
      }),
    )
    const transactions = await esplora.addressTransactions(address)

    // The chain's top page starts with the one that confirmed.
    expect(asked).toEqual([firstPage, pageAfter(1_004), chainTop, chainPageAfter(4)])
    expect(txids(transactions)).toEqual(
      [1_000, 1_002, 1_003, 1_004, 1_001, 1, 2, 3, 4, 5, 6, 7].map(txidOf),
    )
    expect(transactions[4]?.blockHeight).toBe(501)
  })

  // Electrs indexes a block before it updates its mempool, so for a moment it lists the block's
  // transactions as both, and finds one a page is asked after in its mempool first.
  it("reads on down the chain while electrs still holds a new block's transactions in its mempool", async () => {
    const block = [1_002, 1_000, 1_001].map((id) => rawTransaction(id, 501))
    const history = [...historyOf(3, 0), ...block, ...historyOf(0, 60)]
    const transactions = await esploraOf(fakeElectrs(history)).addressTransactions(address)

    expect(asked.slice(0, 2)).toEqual([firstPage, chainPageAfter(1_000)])
    expect(txids(transactions)).toEqual(txids([...block, ...historyOf(0, 47)]))
    expect(transactions.every(({ blockHeight }) => blockHeight !== null)).toBe(true)
  })

  it('reads on past pages that only confirm transactions it listed', async () => {
    const history = historyOf(10, 7)
    const block = history.slice(0, 10).map(({ txid }) => ({ ...rawTransaction(0, 501), txid }))
    const esplora = esploraOf(
      fakeElectrs(history, () => {
        if (asked.length === 2) history.splice(0, 10, ...block)
      }),
    )
    const transactions = await esplora.addressTransactions(address)

    expect(asked).toEqual([
      firstPage,
      pageAfter(1_004),
      pageAfter(1_009),
      chainTop,
      ...[1_004, 1_009, 5].map(chainPageAfter),
    ])
    expect(txids(transactions)).toEqual(txids(history))
    expect(transactions.every(({ blockHeight }) => blockHeight !== null)).toBe(true)
  })

  it('asks for the chain from its top once a block confirmed the transaction a page is asked after', async () => {
    const history = historyOf(5, 7)
    const esplora = esploraOf(
      fakeElectrs(history, () => {
        if (asked.length !== 1) return

        // The block holds one the mempool never listed, then the fifth and the third.
        history.splice(
          0,
          5,
          ...[1_000, 1_001, 1_003].map((id) => rawTransaction(id, null)),
          ...[1_500, 1_004, 1_002].map((id) => rawTransaction(id, 501)),
        )
      }),
    )
    const transactions = await esplora.addressTransactions(address)

    expect(asked).toEqual([firstPage, pageAfter(1_004), chainTop, ...[2, 7].map(chainPageAfter)])
    expect(txids(transactions)).toEqual(txids(history))
    expect(transactions.map(({ blockHeight }) => blockHeight).slice(0, 6)).toEqual([
      null,
      null,
      null,
      501,
      501,
      501,
    ])
  })

  it('ends the read at a page that lists nothing new, as from a server that ignores what a page is asked after', async () => {
    const page = historyOf(0, 12).slice(0, historyPageSize)
    const transactions = await esploraOf(async (url) => {
      asked.push(url)

      return Response.json(page)
    }).addressTransactions(address)

    expect(txids(transactions)).toEqual(txids(page))
    expect(asked).toEqual([firstPage, chainPageAfter(5)])
  })

  // Whoever pays an address can replace a transaction of theirs between any two pages.
  it('reads on from the transaction before one that was replaced since it was listed', async () => {
    const history = historyOf(7, 3)
    const esplora = esploraOf(
      fakeElectrs(history, () => {
        if (asked.length !== 1) return

        history.splice(4, 1)
        // Its replacement arrives last in the mempool.
        history.splice(6, 0, rawTransaction(1_100, null))
      }),
    )
    const transactions = await esplora.addressTransactions(address)

    expect(asked).toEqual([firstPage, pageAfter(1_004), pageAfter(1_003), chainPageAfter(2)])
    expect(txids(transactions)).toEqual(txids(history))
    expect(txids(transactions)).not.toContain(txidOf(1_004))
  })

  it('starts from the top again once every transaction it listed was replaced', async () => {
    const history = historyOf(historyPageSize, 2)
    const esplora = esploraOf(
      fakeElectrs(history, () => {
        if (asked.length !== 1) return

        history.splice(
          0,
          historyPageSize,
          ...Array.from({ length: historyPageSize }, (_, index) =>
            rawTransaction(1_100 + index, null),
          ),
        )
      }),
    )
    const transactions = await esplora.addressTransactions(address)

    expect(asked).toEqual([
      firstPage,
      ...[1_004, 1_003, 1_002, 1_001, 1_000].map(pageAfter),
      firstPage,
      pageAfter(1_104),
      chainTop,
    ])
    expect(txids(transactions)).toEqual(txids(history))
  })

  it('fails once a server refuses to read on from more transactions than a read lists', async () => {
    const esplora = esploraOf(async (url) => {
      asked.push(url)

      if (url.includes('after_txid')) return new Response('after_txid not found', { status: 422 })

      return Response.json(
        Array.from({ length: historyPageSize }, (_, index) =>
          rawTransaction(asked.length * historyPageSize + index, null),
        ),
      )
    })

    await expect(esplora.addressTransactions(address)).rejects.toThrow('after_txid not found')
    // Ten pages, each listed and then dropped, and one more page with the refusal that is too many.
    expect(asked).toHaveLength((historyLength / historyPageSize) * (historyPageSize + 1) + 2)
  })

  it("reads a page of the chain's after a transaction, and from its top after none", async () => {
    const history = historyOf(2, 12)
    const esplora = esploraOf(fakeElectrs(history))

    expect(txids(await esplora.addressChainPage(address, null))).toEqual(
      [1, 2, 3, 4, 5].map(txidOf),
    )
    expect(txids(await esplora.addressChainPage(address, txidOf(10)))).toEqual([11, 12].map(txidOf))
    expect(await esplora.addressChainPage(address, txidOf(12))).toEqual([])
    expect(asked).toEqual([chainTop, chainPageAfter(10), chainPageAfter(12)])
  })

  it("refuses a page of the chain's that lists an unconfirmed transaction", async () => {
    const esplora = esploraOf(async (url) => {
      asked.push(url)

      return Response.json([rawTransaction(1_000, null)])
    })

    await expect(esplora.addressChainPage(address, txidOf(3))).rejects.toThrow(
      "Esplora returned an invalid page of an address's history from http://esplora",
    )
  })

  it('finds every used address in a scan whose pages hold five transactions', async () => {
    const used = Array.from({ length: 12 }, (_, index) => `used-${index}`)
    const history = [
      ...Array.from({ length: 20 }, (_, index) => rawTransaction(100 + index, 900 - index, 'busy')),
      ...used.map((payee, index) => rawTransaction(200 + index, 400 - index, payee)),
    ]
    const found = await esploraOf(fakeElectrs(history)).usedAddresses([
      'busy',
      ...used,
      'unused-0',
      'unused-1',
    ])

    expect(found).toEqual(new Set(['busy', ...used]))
    // The busy address fills the first page, then each page finds five more, then none.
    expect(asked).toEqual(Array.from({ length: 5 }, () => 'http://esplora/addresses/txs?max_txs=5'))
  })

  it('asks the health check for a page of the bulk history', async () => {
    const endpoints = { esploraUrl: 'http://esplora', ordUrl: 'http://ord' }

    await checkEndpointHealth(endpoints, 'regtest', fakeElectrs([]))

    expect(asked).toContain('http://esplora/addresses/txs?max_txs=5')
  })
})
