import { createEsploraClient } from '@saffron/chain'
import { firstOrdinalsOnly, gapLimit } from '@saffron/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { historyResponse } from '../../../packages/chain/test/fake-history'
import { discoverUsedIndexes } from '../src/background/services/address-discovery'
import type { WalletAddress, WalletAddresses } from '../src/background/services/wallet-addresses'
import { type AccountState, emptyAccountState } from '../src/background/state/wallet-state'

type Activity = { confirmed: number; mempool: number }

// A wallet whose ordinals lane is one address, as a miniscript wallet's is.
const addresses: WalletAddresses = {
  layout: 'lanes',
  ordinalsChain: false,
  ordinals: firstOrdinalsOnly(walletAddress('ordinals')),
  payment: (chain, index) => walletAddress(`${chain}-${index}`),
}

// A seed's or a Ledger's, whose ordinals lane is a chain.
const chainAddresses: WalletAddresses = {
  ...addresses,
  ordinalsChain: true,
  ordinals: (index) => walletAddress(`ordinals-${index}`),
}

function walletAddress(address: string): WalletAddress {
  return {
    address,
    role: 'receive',
    spend: { kind: 'key', scriptType: 'p2wpkh', publicKey: '', path: null },
  }
}

let nextTxid = 0

function payment(address: string, confirmed: boolean) {
  nextTxid += 1

  return {
    txid: nextTxid.toString(16).padStart(64, '0'),
    weight: 400,
    status: confirmed
      ? { confirmed: true, block_height: 10, block_hash: '55'.repeat(32) }
      : { confirmed: false },
    vin: [
      {
        is_coinbase: false,
        txid: 'ee'.repeat(32),
        vout: 0,
        prevout: { scriptpubkey_address: 'elsewhere', value: 2_000 },
      },
    ],
    vout: [{ scriptpubkey_address: address, value: 1_000 }],
  }
}

function historyOf(addresses: string[], activityOf: (address: string) => Activity) {
  return addresses.flatMap((address) => {
    const { confirmed, mempool } = activityOf(address)

    return [
      ...Array.from({ length: mempool }, () => payment(address, false)),
      ...Array.from({ length: confirmed }, () => payment(address, true)),
    ]
  })
}

const roundTripMilliseconds = 10

// Like mempool's electrs: the merged history of the addresses asked about, a page at a time. One
// that takes a while to answer shows how many round trips a scan made in a row.
function fakeServer(activityOf: (address: string) => Activity, answersAfterMilliseconds = 0) {
  const queried: string[] = []
  const requests: string[][] = []
  const esplora = createEsploraClient('http://esplora', async (url, init) => {
    if (answersAfterMilliseconds > 0) {
      await new Promise((resolve) => setTimeout(resolve, answersAfterMilliseconds))
    }

    const response = historyResponse(url, init, (asked) => {
      requests.push(asked)
      queried.push(...asked)

      return historyOf(asked, activityOf)
    })

    return response ?? new Response('not found', { status: 404 })
  })

  return { esplora, queried, requests }
}

function usedAt(...used: string[]) {
  return fakeServer((address) => ({ confirmed: used.includes(address) ? 1 : 0, mempool: 0 }))
}

function stateWith(used: Partial<AccountState>): AccountState {
  return { ...emptyAccountState(), ...used }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('address discovery', () => {
  it('finds a payment to an older receive address after a newer one was used', async () => {
    const server = usedAt('receive-0', 'receive-5', 'receive-6')
    const used = await discoverUsedIndexes(
      addresses,
      stateWith({ usedReceiveIndexes: [0, 6] }),
      server.esplora,
    )

    expect(used.receive).toEqual([0, 5, 6])
    expect(server.queried).not.toContain('receive-0')
    expect(server.queried).not.toContain('receive-6')
  })

  it('finds a payment to a payout address reserved past the gap', async () => {
    const reserved = 3 * gapLimit
    const server = usedAt(`receive-${reserved}`)
    const used = await discoverUsedIndexes(
      addresses,
      stateWith({ scanned: true, reservedReceiveIndex: reserved }),
      server.esplora,
    )

    expect(used.receive).toEqual([reserved])
    expect(server.queried).toContain(`receive-${reserved + gapLimit}`)
    expect(server.queried).not.toContain(`receive-${reserved + gapLimit + 1}`)
  })

  it('scans each chain until twenty unused addresses in a row', async () => {
    const server = usedAt('receive-0', 'receive-19', 'receive-40', 'change-3')
    const used = await discoverUsedIndexes(addresses, emptyAccountState(), server.esplora)
    const asked = new Set(server.queried)

    expect(used).toMatchObject({ receive: [0, 19], change: [3], ordinals: [] })
    expect([...asked].filter((address) => address.startsWith('receive-'))).toHaveLength(40)
    expect([...asked].filter((address) => address.startsWith('change-'))).toHaveLength(24)
    // On each chain: the first window, its unused addresses again, then the window past them.
    expect(server.requests.map((asked) => asked.length)).toEqual([20, 20, 18, 19, 20, 4])
  })

  it('asks about every chain of an account it scanned before in one request, then past it', async () => {
    const server = usedAt('receive-0', 'receive-19', 'receive-40', 'change-3')
    const used = await discoverUsedIndexes(addresses, stateWith({ scanned: true }), server.esplora)

    expect(used).toMatchObject({ receive: [0, 19], change: [3], ordinals: [] })
    // One combined first window, its unused addresses again, then only the window past them on each
    // chain.
    expect(server.requests.map((asked) => asked.length)).toEqual([40, 37, 20, 4])
  })

  it("pages through each chain's history at once on an account no sync has scanned", async () => {
    vi.useFakeTimers()

    const firstTen = Array.from({ length: 10 }, (_, index) => index)
    const server = fakeServer(
      (address) => ({ confirmed: Number(address.split('-')[1]) < 10 ? 1 : 0, mempool: 0 }),
      roundTripMilliseconds,
    )
    const startedAt = Date.now()
    const discovery = discoverUsedIndexes(chainAddresses, emptyAccountState(), server.esplora)

    await vi.runAllTimersAsync()

    expect(await discovery).toMatchObject({
      receive: firstTen,
      change: firstTen,
      ordinals: firstTen,
    })
    // A chain takes two pages of five used addresses, an empty one and the window past them. One
    // request for the three would page through all thirty before any chain went on.
    expect(Date.now() - startedAt).toBe(4 * roundTripMilliseconds)
  })

  it('counts an address with only a mempool transaction as used', async () => {
    const server = fakeServer((address) => ({
      confirmed: 0,
      mempool: address === 'receive-0' ? 1 : 0,
    }))

    expect(await discoverUsedIndexes(addresses, emptyAccountState(), server.esplora)).toMatchObject(
      {
        receive: [0],
        change: [],
        ordinals: [],
      },
    )
  })

  it('starts after the last used index it recorded and keeps every recorded index', async () => {
    const server = usedAt('receive-12')
    const used = await discoverUsedIndexes(
      addresses,
      stateWith({ usedReceiveIndexes: [2, 10], usedChangeIndexes: [0] }),
      server.esplora,
    )

    expect(used).toMatchObject({ receive: [2, 10, 12], change: [0], ordinals: [] })
    expect(server.queried).not.toContain('receive-10')
    expect(server.queried).toContain('receive-11')
  })

  it('finds used addresses in every batch of a wide window', async () => {
    const server = usedAt('receive-30', 'receive-180', 'receive-265')
    const used = await discoverUsedIndexes(
      addresses,
      stateWith({ usedReceiveIndexes: [0, 250], issuedReceiveIndex: 250 }),
      server.esplora,
    )

    expect(used.receive).toEqual([0, 30, 180, 250, 265])
    // The window up to 270, without the two known indexes, is three batches.
    expect(server.requests.map((asked) => asked.length)).toContain(100)
    expect(server.queried).toContain('receive-285')
    expect(server.queried).not.toContain('receive-286')
  })

  it('restores a heavily used wallet from a fresh state', async () => {
    const server = fakeServer((address) => {
      const [chain, index] = address.split('-')
      const usedCount = chain === 'receive' ? 2_500 : 1_500

      return { confirmed: Number(index) < usedCount ? 1 : 0, mempool: 0 }
    })
    const used = await discoverUsedIndexes(addresses, emptyAccountState(), server.esplora)

    expect([used.receive.length, used.change.length]).toEqual([2_500, 1_500])
    expect(new Set(server.queried).size).toBe(2_520 + 1_520)
    // A window of twenty in four requests, five used addresses each, then the last, empty one.
    expect(server.requests).toHaveLength(4 * 125 + 1 + 4 * 75 + 1)
  })

  it('fails when the server reports every address as used', async () => {
    const server = fakeServer(() => ({ confirmed: 1, mempool: 0 }))

    await expect(
      discoverUsedIndexes(addresses, emptyAccountState(), server.esplora),
    ).rejects.toThrow('The server reports more used addresses than Saffron can scan.')
  })

  it('fails when Esplora refuses the addresses of either chain', async () => {
    const esplora = createEsploraClient('http://esplora', async (_url, init) => {
      if (String(init?.body).includes('change-')) return new Response('bad', { status: 400 })

      return Response.json([])
    })

    await expect(discoverUsedIndexes(addresses, emptyAccountState(), esplora)).rejects.toThrow()
  })

  it('asks about the windows of an account it scanned before in one combined request', async () => {
    const server = usedAt()

    await discoverUsedIndexes(addresses, stateWith({ scanned: true }), server.esplora)

    expect(server.requests.map((asked) => asked.length)).toEqual([40])
  })

  it('checks the normal gap and the gap after a recovered protected address in one request', async () => {
    const state = stateWith({ scanned: true, usedOrdinalsIndexes: [500] })
    const server = usedAt()
    const used = await discoverUsedIndexes(chainAddresses, state, server.esplora)
    expect(used.ordinals).toEqual([500])
    expect(server.requests.map((batch) => batch.length)).toEqual([4 * gapLimit])
    expect(server.queried).toContain('ordinals-19')
    expect(server.queried).not.toContain('ordinals-20')
    expect(server.queried).not.toContain('ordinals-499')
    expect(server.queried).toContain('ordinals-520')
  })

  it('extends both gaps when new payments land near the seed and recovered indexes', async () => {
    const server = usedAt('ordinals-19', 'ordinals-39', 'ordinals-520', 'ordinals-540')
    const used = await discoverUsedIndexes(
      chainAddresses,
      stateWith({ scanned: true, usedOrdinalsIndexes: [500] }),
      server.esplora,
    )
    expect(used.ordinals).toEqual([19, 39, 500, 520, 540])
    expect(server.queried).not.toContain('ordinals-499')
    expect(server.queried).toContain('ordinals-59')
    expect(server.queried).toContain('ordinals-560')
  })

  it('still finds payments to reserved change and explicitly added protected addresses', async () => {
    const server = usedAt('change-25', 'ordinals-24')
    const used = await discoverUsedIndexes(
      chainAddresses,
      stateWith({
        scanned: true,
        usedChangeIndexes: [30],
        reservedChangeIndex: 32,
        addedOrdinalsIndexes: [24],
        usedReceiveIndexes: [500],
      }),
      server.esplora,
    )
    expect(used.change).toEqual([25, 30])
    expect(used.ordinals).toEqual([24])
    expect(used.scannedReceiveThrough).toBe(gapLimit - 1)
  })

  it('resolves each address once where the windows are too wide for one request', async () => {
    const server = usedAt()
    const resolved: string[] = []
    const counted: WalletAddresses = {
      ...addresses,
      payment: (chain, index) => {
        resolved.push(`${chain}-${index}`)

        return addresses.payment(chain, index)
      },
    }

    const anchors = [19, 39, 59, 60]
    await discoverUsedIndexes(
      counted,
      stateWith({ scanned: true, usedReceiveIndexes: anchors, usedChangeIndexes: anchors }),
      server.esplora,
    )

    // Each chain's window of eighty-one misses its four known addresses.
    expect(server.requests.map((asked) => asked.length)).toEqual([77, 77])
    expect(resolved).toHaveLength(154)
    expect(new Set(resolved).size).toBe(154)
  })

  it('fails when Esplora answers a malformed transaction list', async () => {
    const esplora = createEsploraClient('http://esplora', async () => Response.json({}))

    await expect(discoverUsedIndexes(addresses, emptyAccountState(), esplora)).rejects.toThrow(
      'Esplora returned an invalid transaction list',
    )
  })

  it('scans a chain of ordinals addresses as it does the payment chains', async () => {
    const server = usedAt('ordinals-2', 'ordinals-21')
    const used = await discoverUsedIndexes(chainAddresses, emptyAccountState(), server.esplora)
    const asked = server.queried.filter((address) => address.startsWith('ordinals-'))

    expect(used).toMatchObject({ receive: [], change: [], ordinals: [2, 21] })
    expect(new Set(asked).size).toBe(42)
    expect(asked).toContain('ordinals-41')
    expect(asked).not.toContain('ordinals-42')
  })

  it('keeps every ordinals index it recorded and asks about none of them again', async () => {
    const server = usedAt('ordinals-4')
    const used = await discoverUsedIndexes(
      chainAddresses,
      stateWith({ usedOrdinalsIndexes: [0, 6] }),
      server.esplora,
    )

    expect(used.ordinals).toEqual([0, 4, 6])
    expect(server.queried).not.toContain('ordinals-0')
    expect(server.queried).not.toContain('ordinals-6')
    expect(server.queried).toContain('ordinals-26')
  })

  it('asks about no ordinals address where the lane is one address', async () => {
    const server = usedAt()

    await discoverUsedIndexes(addresses, emptyAccountState(), server.esplora)

    expect(server.queried.filter((address) => address.startsWith('ordinals'))).toEqual([])
  })

  it('scans nothing for a single-address wallet', async () => {
    const server = usedAt()
    const single: WalletAddresses = { ...addresses, layout: 'single-address' }

    expect(await discoverUsedIndexes(single, emptyAccountState(), server.esplora)).toEqual({
      receive: [],
      change: [],
      ordinals: [],
    })
    expect(server.queried).toEqual([])
  })
})
