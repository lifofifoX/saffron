import { expect } from 'vitest'
import { createEsploraClient, type Fetcher, historyPageSize } from '../src'
import { historyResponse } from './fake-history'

export type RawTransaction = ReturnType<typeof rawTransaction>

export const address = 'bcrt1qpaid'
export const firstPage = `http://esplora/address/${address}/txs?max_txs=5`
export const chainTop = `http://esplora/address/${address}/txs/chain?max_txs=5`
export const asked: string[] = []

export function txidOf(id: number): string {
  return id.toString(16).padStart(64, '0')
}

// The transaction a payment spends an output of: each payment one of its own, as no two that a
// chain holds spend the same.
function fundingTxidOf(id: number): string {
  return `ee${id.toString(16).padStart(62, '0')}`
}

export function pageAfter(id: number): string {
  return `${firstPage}&after_txid=${txidOf(id)}`
}

// The chain's page after a confirmed transaction.
export function chainPageAfter(id: number): string {
  return `http://esplora/address/${address}/txs/chain/${txidOf(id)}?max_txs=5`
}

export function blockHashAt(height: number): string {
  return `${'b'.repeat(56)}${height.toString(16).padStart(8, '0')}`
}

export function rawTransaction(id: number, blockHeight: number | null, payee = address) {
  return {
    txid: txidOf(id),
    weight: 400,
    status:
      blockHeight === null
        ? { confirmed: false }
        : { confirmed: true, block_height: blockHeight, block_hash: blockHashAt(blockHeight) },
    vin: [
      {
        is_coinbase: false,
        txid: fundingTxidOf(id),
        vout: 0,
        prevout: { scriptpubkey_address: 'bcrt1qpayer', value: 2_000 },
      },
    ],
    vout: [{ scriptpubkey_address: payee, value: 1_000 }],
  }
}

// The mempool's transactions, numbered from 1,000, then the chain's, from 1, newest first.
export function historyOf(unconfirmed: number, confirmed: number): RawTransaction[] {
  return [
    ...Array.from({ length: unconfirmed }, (_, index) => rawTransaction(1_000 + index, null)),
    ...Array.from({ length: confirmed }, (_, index) => rawTransaction(index + 1, 500 - index)),
  ]
}

function touches({ vin, vout }: RawTransaction, addresses: string[]): boolean {
  return [...vin.map(({ prevout }) => prevout), ...vout].some((output) =>
    addresses.includes(output.scriptpubkey_address),
  )
}

// Like mempool's electrs, serving a history that can change after each request.
export function fakeElectrs(
  history: RawTransaction[],
  afterRequest: () => void = () => {},
): Fetcher {
  return async (url, init) => {
    asked.push(url)

    const response =
      historyResponse(url, init, (addresses) =>
        history.filter((transaction) => touches(transaction, addresses)),
      ) ?? new Response('not found', { status: 404 })

    afterRequest()

    return response
  }
}

export function esploraOf(fetcher: Fetcher) {
  return createEsploraClient('http://esplora', fetcher, 1_000, [])
}

export function txids(transactions: { txid: string }[]): string[] {
  return transactions.map(({ txid }) => txid)
}

// Anyone can pay an address, so no answer about its history may hold more than a page of it.
export function expectPagedHistories(): void {
  const histories = asked.filter((url) => /\/address\/[^/]+\/txs|\/addresses\/txs/.test(url))

  asked.length = 0
  expect(
    histories.filter((url) => new URL(url).searchParams.get('max_txs') !== String(historyPageSize)),
  ).toEqual([])
}
