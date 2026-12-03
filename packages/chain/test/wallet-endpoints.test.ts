import { describe, expect, it } from 'vitest'
import {
  ChainError,
  createEsploraClient,
  createOrdClient,
  maximumParentsKept,
  ordPreviewPrefix,
} from '../src'
import { fakeFetcher } from './fake-fetcher'
import { rawTransaction } from './raw-transaction'

const address = 'bcrt1pdau49qud8f4f4j0e32xf07e4vxpkd24k4zts2ntgads2cydgykvs26yn24'
const txid = 'f52269387c34d1bd48f023ccd57fa9107e37f67309ecdaa53b0f3bf1a0d8ea13'

function rawStats(transactionCount: number) {
  return {
    tx_count: transactionCount,
    funded_txo_count: 0,
    funded_txo_sum: 0,
    spent_txo_count: 0,
    spent_txo_sum: 0,
  }
}

describe('Esplora wallet endpoints', () => {
  it('counts confirmed and mempool transactions for an address', async () => {
    const fetcher = fakeFetcher({
      [`http://esplora/address/${address}`]: {
        body: { chain_stats: rawStats(2), mempool_stats: rawStats(1) },
      },
    })

    expect(
      await createEsploraClient('http://esplora', fetcher).addressTransactionCount(address),
    ).toBe(3)
  })

  it('reads the funded and spent totals for an address', async () => {
    const fetcher = fakeFetcher({
      [`http://esplora/address/${address}`]: {
        body: {
          chain_stats: {
            tx_count: 2,
            funded_txo_count: 2,
            funded_txo_sum: 15_000,
            spent_txo_count: 1,
            spent_txo_sum: 5_000,
          },
          mempool_stats: rawStats(0),
        },
      },
    })

    expect(await createEsploraClient('http://esplora', fetcher).addressStats(address)).toEqual({
      confirmed: {
        transactionCount: 2,
        fundedOutputCount: 2,
        fundedSum: 15_000,
        spentOutputCount: 1,
        spentSum: 5_000,
      },
      mempool: {
        transactionCount: 0,
        fundedOutputCount: 0,
        fundedSum: 0,
        spentOutputCount: 0,
        spentSum: 0,
      },
    })
  })

  it.each([
    [
      'a negative transaction count',
      { chain_stats: { ...rawStats(0), tx_count: -1 }, mempool_stats: rawStats(0) },
    ],
    ['a missing transaction count', { chain_stats: rawStats(1), mempool_stats: {} }],
    [
      'a missing funded count',
      { chain_stats: { ...rawStats(1), funded_txo_count: undefined }, mempool_stats: rawStats(0) },
    ],
    [
      'a fractional count',
      { chain_stats: { ...rawStats(0), tx_count: 1.5 }, mempool_stats: rawStats(0) },
    ],
    [
      'a count given as text',
      { chain_stats: { ...rawStats(0), tx_count: '1' }, mempool_stats: rawStats(0) },
    ],
    [
      'a negative funded sum',
      { chain_stats: { ...rawStats(1), funded_txo_sum: -5 }, mempool_stats: rawStats(0) },
    ],
    [
      'an unsafe spent count',
      { chain_stats: { ...rawStats(1), spent_txo_count: 2 ** 53 }, mempool_stats: rawStats(0) },
    ],
    ['missing mempool stats', { chain_stats: rawStats(1) }],
  ])('rejects address stats with %s, which would read as an unused address', async (_, body) => {
    const fetcher = fakeFetcher({ [`http://esplora/address/${address}`]: { body } })

    await expect(
      createEsploraClient('http://esplora', fetcher).addressTransactionCount(address),
    ).rejects.toThrow('invalid address stats')
  })

  it('maps UTXOs with bigint values and null heights for mempool outputs', async () => {
    const fetcher = fakeFetcher({
      [`http://esplora/address/${address}/utxo`]: {
        body: [
          {
            txid,
            vout: 0,
            value: 10000,
            status: { confirmed: true, block_height: 104, block_hash: '33'.repeat(32) },
          },
          { txid, vout: 1, value: 2500, status: { confirmed: false } },
        ],
      },
    })

    expect(await createEsploraClient('http://esplora', fetcher).addressUtxos(address)).toEqual([
      { txid, vout: 0, value: 10000n, blockHeight: 104, blockHash: '33'.repeat(32) },
      { txid, vout: 1, value: 2500n, blockHeight: null, blockHash: null },
    ])
  })

  it('maps transactions including coinbase inputs without a prevout', async () => {
    const fetcher = fakeFetcher({
      [`http://esplora/address/${address}/txs?max_txs=5`]: {
        body: [
          {
            txid,
            fee: 0,
            weight: 561,
            status: {
              confirmed: true,
              block_height: 1,
              block_hash: '44'.repeat(32),
              block_time: 1700000000,
            },
            vin: [{ is_coinbase: true, prevout: null }],
            vout: [{ scriptpubkey_address: address, value: 5000000000 }, { value: 0 }],
          },
        ],
      },
    })
    const [transaction] = await createEsploraClient('http://esplora', fetcher).addressTransactions(
      address,
    )

    expect(transaction).toEqual({
      txid,
      isCoinbase: true,
      blockHeight: 1,
      blockHash: '44'.repeat(32),
      blockTime: 1700000000,
      virtualSize: 141,
      inputs: [{ outpoint: null, address: null, value: 0n }],
      outputs: [
        { address, value: 5000000000n },
        { address: null, value: 0n },
      ],
    })
  })

  it('broadcasts the raw transaction as plain text and returns the txid', async () => {
    const sent = rawTransaction()
    const requests: RequestInit[] = []
    const fetcher = async (_url: string, init?: RequestInit) => {
      requests.push(init ?? {})

      return new Response(`${sent.txid}\n`)
    }

    expect(await createEsploraClient('http://esplora', fetcher).broadcast(sent.hex)).toBe(sent.txid)
    expect(requests[0]).toMatchObject({ method: 'POST', body: sent.hex })
  })

  it.each([
    ['a page', '<html>Sign in</html>'],
    ['nothing', ''],
    ["another transaction's ID", rawTransaction('22').txid],
  ])('refuses a broadcast answered with %s in place of its ID', async (_name, answer) => {
    const fetcher = async () => new Response(answer)

    await expect(
      createEsploraClient('http://esplora', fetcher).broadcast(rawTransaction().hex),
    ).rejects.toThrow(
      new ChainError(
        "Esplora answered a broadcast without the transaction's ID from http://esplora",
      ),
    )
  })
})

describe('ord wallet endpoints', () => {
  it('posts outpoints in batches of 100', async () => {
    const bodies: string[][] = []
    const fetcher = async (_url: string, init?: RequestInit) => {
      const outpoints = JSON.parse(String(init?.body)) as string[]

      bodies.push(outpoints)

      return Response.json(
        outpoints.map((outpoint, index) => ({
          outpoint,
          indexed: true,
          inscriptions: index === 0 ? [`${txid}i0`] : [],
        })),
      )
    }
    const outpoints = Array.from({ length: 150 }, (_, index) => `${txid}:${index}`)
    const outputs = await createOrdClient('http://ord', fetcher).outputs(outpoints)

    expect(bodies.map((body) => body.length)).toEqual([100, 50])
    expect(outputs).toHaveLength(150)
    expect(outputs[0]).toEqual({
      outpoint: `${txid}:0`,
      indexed: true,
      inscriptions: [`${txid}i0`],
    })
  })

  it('reports inscriptions as unknown when ord runs without their index', async () => {
    const fetcher = async () =>
      Response.json([{ outpoint: `${txid}:0`, indexed: true, inscriptions: null }])

    expect(await createOrdClient('http://ord', fetcher).outputs([`${txid}:0`])).toEqual([
      { outpoint: `${txid}:0`, indexed: true, inscriptions: null },
    ])
  })

  it.each([
    { inscriptions: { a: 1 } },
    { inscriptions: 'abc' },
    { inscriptions: [1] },
    { indexed: 'yes' },
  ])('rejects a malformed output %o', async (field) => {
    const fetcher = async () =>
      Response.json([{ outpoint: `${txid}:0`, indexed: true, inscriptions: [], ...field }])

    await expect(createOrdClient('http://ord', fetcher).outputs([`${txid}:0`])).rejects.toThrow(
      'ord returned invalid outputs',
    )
  })

  it.each([
    ['leaves out an outpoint', []],
    ['answers another outpoint', [{ outpoint: `${txid}:1`, indexed: true, inscriptions: [] }]],
  ])('rejects an answer that %s', async (_, answer) => {
    const fetcher = async () => Response.json(answer)

    await expect(createOrdClient('http://ord', fetcher).outputs([`${txid}:0`])).rejects.toThrow(
      'ord returned invalid outputs',
    )
  })

  it('rejects an answer that is not a list', async () => {
    const fetcher = async () => Response.json({ outputs: [] })

    await expect(createOrdClient('http://ord', fetcher).outputs([`${txid}:0`])).rejects.toThrow(
      'ord returned invalid outputs',
    )
  })

  it('reads inscription metadata in one request per 100, typed by the content ord serves', async () => {
    const fetcher = fakeFetcher({
      'http://ord/inscriptions': {
        body: [
          {
            id: `${txid}i0`,
            number: 0,
            content_type: 'text/plain;charset=utf-8',
            effective_content_type: 'text/plain;charset=utf-8',
            content_length: 27,
            satpoint: `${txid}:0:0`,
            parents: [],
          },
          {
            id: `${txid}i1`,
            number: 1,
            content_type: null,
            effective_content_type: null,
            parents: [`${txid}i0`],
          },
          // A delegate's content is what ord serves, so its type is the one that counts.
          {
            id: `${txid}i2`,
            number: 2,
            content_type: null,
            effective_content_type: 'image/png',
            parents: [`${txid}i0`, `${txid}i1`],
          },
        ],
      },
    })

    expect(
      await createOrdClient('http://ord', fetcher).inscriptions([
        `${txid}i0`,
        `${txid}i1`,
        `${txid}i2`,
      ]),
    ).toEqual([
      { id: `${txid}i0`, number: 0, contentType: 'text/plain;charset=utf-8', parents: [] },
      { id: `${txid}i1`, number: 1, contentType: null, parents: [`${txid}i0`] },
      {
        id: `${txid}i2`,
        number: 2,
        contentType: 'image/png',
        parents: [`${txid}i0`, `${txid}i1`],
      },
    ])
  })

  it('keeps the first parents of an inscription that names many', async () => {
    const id = `${txid}i0`
    const parents = Array.from(
      { length: maximumParentsKept + 1 },
      (_, position) => `${txid}i${position + 1}`,
    )
    const fetcher = fakeFetcher({
      'http://ord/inscriptions': {
        body: [{ id, number: 0, effective_content_type: null, parents }],
      },
    })

    const [inscription] = await createOrdClient('http://ord', fetcher).inscriptions([id])

    expect(inscription?.parents).toEqual(parents.slice(0, maximumParentsKept))
  })

  it.each([
    { id: `${txid}i1` },
    { number: '0' },
    { effective_content_type: 5 },
    { effective_content_type: undefined },
    { parents: undefined },
    { parents: `${txid}i1` },
    { parents: ['not an inscription'] },
  ])('rejects malformed inscription metadata %o', async (field) => {
    const id = `${txid}i0`
    const fetcher = fakeFetcher({
      'http://ord/inscriptions': {
        body: [{ id, number: 0, effective_content_type: null, parents: [], ...field }],
      },
    })

    await expect(createOrdClient('http://ord', fetcher).inscriptions([id])).rejects.toThrow(
      'ord returned an invalid inscription',
    )
  })

  it('builds content and preview URLs', () => {
    const client = createOrdClient('http://ord/')

    expect(client.contentUrl('abci0')).toBe('http://ord/content/abci0')
    expect(client.previewUrl('abci0')).toBe('http://ord/preview/abci0')
    expect(ordPreviewPrefix('http://ord/')).toBe('http://ord/preview/')
  })
})
