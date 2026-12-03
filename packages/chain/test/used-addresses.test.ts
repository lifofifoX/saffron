import { describe, expect, it } from 'vitest'
import { addressBatchSize, createEsploraClient, requestConcurrency } from '../src'
import { historyResponse } from './fake-history'

type Touch = { address: string; spends?: boolean; confirmed?: boolean }

function rawTransaction(id: number, { address, spends = false, confirmed = true }: Touch) {
  const output = { scriptpubkey_address: address, value: 1_000 }
  const elsewhere = { scriptpubkey_address: 'bcrt1qelsewhere', value: 900 }

  return {
    txid: id.toString(16).padStart(64, '0'),
    weight: 400,
    status: confirmed
      ? { confirmed: true, block_height: 10, block_hash: '55'.repeat(32) }
      : { confirmed: false },
    vin: [
      { is_coinbase: false, txid: 'ee'.repeat(32), vout: 0, prevout: spends ? output : elsewhere },
    ],
    vout: [spends ? elsewhere : output],
  }
}

// Like mempool's electrs: the merged history of the addresses asked about, a page at a time.
function fakeElectrs(touches: Touch[]) {
  const asked: string[][] = []
  const inits: RequestInit[] = []
  const history = touches.map((touch, id) => ({ touch, raw: rawTransaction(id, touch) }))
  const fetcher = async (url: string, init?: RequestInit) => {
    inits.push(init ?? {})

    const response = historyResponse(url, init, (addresses) => {
      asked.push(addresses)

      return history.filter(({ touch }) => addresses.includes(touch.address)).map(({ raw }) => raw)
    })

    return response ?? new Response('not found', { status: 404 })
  }

  return { esplora: createEsploraClient('http://esplora', fetcher), asked, inits }
}

describe('used addresses in bulk', () => {
  it('asks once, as plain text, about addresses nobody used', async () => {
    const { esplora, asked, inits } = fakeElectrs([])

    expect(await esplora.usedAddresses(['first', 'second'])).toEqual(new Set())
    expect(asked).toEqual([['first', 'second']])
    expect(inits[0]).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'text/plain' } })
  })

  it('drops each address a page touches and asks about the rest again', async () => {
    const busy = Array.from({ length: 80 }, (): Touch => ({ address: 'busy' }))
    const { esplora, asked } = fakeElectrs([
      ...busy,
      { address: 'spender', spends: true, confirmed: false },
      { address: 'quiet' },
    ])
    const used = await esplora.usedAddresses(['busy', 'spender', 'quiet', 'unused'])

    expect(used).toEqual(new Set(['busy', 'spender', 'quiet']))
    // The first page holds only busy and the spender's mempool transaction; quiet shows next.
    expect(asked).toEqual([['busy', 'spender', 'quiet', 'unused'], ['quiet', 'unused'], ['unused']])
  })

  it('asks no more once every address shows as used', async () => {
    const { esplora, asked } = fakeElectrs([{ address: 'first' }, { address: 'second' }])

    expect(await esplora.usedAddresses(['first', 'second'])).toEqual(new Set(['first', 'second']))
    expect(asked).toHaveLength(1)
  })

  it(`asks about at most ${addressBatchSize} addresses per request`, async () => {
    const addresses = Array.from({ length: 250 }, (_, index) => `address-${index}`)
    const { esplora, asked } = fakeElectrs([])

    await esplora.usedAddresses(addresses)

    expect(asked.map((batch) => batch.length).sort()).toEqual([100, 100, 50])
  })

  it('merges the used addresses of every batch', async () => {
    const addresses = Array.from({ length: 250 }, (_, index) => `address-${index}`)
    const { esplora } = fakeElectrs([
      { address: 'address-30' },
      { address: 'address-120', spends: true },
      { address: 'address-230', confirmed: false },
    ])

    expect(await esplora.usedAddresses(addresses)).toEqual(
      new Set(['address-30', 'address-120', 'address-230']),
    )
  })

  it('marks every address one transaction spends', async () => {
    const asked: string[][] = []
    const consolidation = {
      ...rawTransaction(1, { address: 'first', spends: true }),
      vin: ['first', 'second'].map((address, vout) => ({
        is_coinbase: false,
        txid: 'ee'.repeat(32),
        vout,
        prevout: { scriptpubkey_address: address, value: 1_000 },
      })),
    }
    const fetcher = async (_url: string, init?: RequestInit) => {
      asked.push(JSON.parse(String(init?.body)))

      return Response.json(asked.length === 1 ? [consolidation] : [])
    }
    const esplora = createEsploraClient('http://esplora', fetcher)

    expect(await esplora.usedAddresses(['first', 'second', 'third'])).toEqual(
      new Set(['first', 'second']),
    )
    expect(asked).toEqual([['first', 'second', 'third'], ['third']])
  })

  it(`asks about at most ${requestConcurrency} batches at a time`, async () => {
    const addresses = Array.from({ length: 1_000 }, (_, index) => `address-${index}`)
    let inFlight = 0
    let mostInFlight = 0
    const fetcher = async () => {
      inFlight += 1
      mostInFlight = Math.max(mostInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 1))
      inFlight -= 1

      return Response.json([])
    }
    const esplora = createEsploraClient('http://esplora', fetcher)

    await esplora.usedAddresses(addresses)

    expect(mostInFlight).toBe(requestConcurrency)
  })

  it('asks again with the same request after a server error', async () => {
    const inits: RequestInit[] = []
    const fetcher = async (_url: string, init?: RequestInit) => {
      inits.push(init ?? {})

      return inits.length === 1 ? new Response('busy', { status: 503 }) : Response.json([])
    }
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [0])

    expect(await esplora.usedAddresses(['mine'])).toEqual(new Set())
    expect(inits.map(({ method, body }) => [method, body])).toEqual([
      ['POST', '["mine"]'],
      ['POST', '["mine"]'],
    ])
  })

  it('fails when a page touches none of the addresses asked about', async () => {
    const fetcher = async () => Response.json([rawTransaction(1, { address: 'someone-else' })])
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [])

    await expect(esplora.usedAddresses(['mine'])).rejects.toThrow('transactions of other addresses')
  })

  it('fails when the answer is not a transaction list', async () => {
    const fetcher = async () => Response.json({ error: 'nope' })
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [])

    await expect(esplora.usedAddresses(['mine'])).rejects.toThrow('invalid transaction list')
  })
})
