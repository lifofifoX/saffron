import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkEndpointHealth } from '../src'
import { fakeFetcher } from './fake-fetcher'

const endpoints = { esploraUrl: 'http://esplora', ordUrl: 'http://ord' }
const genesisSpends =
  'http://esplora/txs/outspends?txids=4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b'
const addressHistories = 'http://esplora/addresses/txs?max_txs=5'
const tipHash = '33'.repeat(32)
const tipMedianTime = 1_700_000_000

function healthyRoutes(overrides: { esploraHeight?: number; ordStatus?: object } = {}) {
  return {
    'http://esplora/blocks': {
      body: [
        {
          id: tipHash,
          height: overrides.esploraHeight ?? 150,
          previousblockhash: '22'.repeat(32),
          mediantime: tipMedianTime,
        },
      ],
    },
    [genesisSpends]: { body: [[{ spent: false }]] },
    [addressHistories]: { body: [] },
    'http://ord/status': {
      body: overrides.ordStatus ?? {
        chain: 'regtest',
        height: 150,
        inscription_index: true,
        sat_index: true,
      },
    },
  }
}

describe('endpoint health', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reports no problems when both services agree', async () => {
    const health = await checkEndpointHealth(endpoints, 'regtest', fakeFetcher(healthyRoutes()))

    expect(health).toEqual({ esploraHeight: 150, ordHeight: 150, problems: [] })
  })

  it('flags an Esplora that reads no spends in bulk, as only mempool electrs does', async () => {
    const { [genesisSpends]: _, ...routes } = healthyRoutes()
    const health = await checkEndpointHealth(endpoints, 'regtest', fakeFetcher(routes))

    expect(health.problems).toEqual([
      { kind: 'esplora-without-bulk-routes', message: expect.stringContaining('404') },
    ])
  })

  it('flags an Esplora that reads no address histories in bulk', async () => {
    const { [addressHistories]: _, ...routes } = healthyRoutes()
    const health = await checkEndpointHealth(endpoints, 'regtest', fakeFetcher(routes))

    expect(health.problems).toEqual([
      { kind: 'esplora-without-bulk-routes', message: expect.stringContaining('404') },
    ])
  })

  it('flags ord lagging behind the Esplora tip', async () => {
    const fetcher = fakeFetcher(healthyRoutes({ esploraHeight: 153 }))
    const health = await checkEndpointHealth(endpoints, 'regtest', fetcher)

    expect(health.problems).toEqual([{ kind: 'ord-behind', blocksBehind: 3 }])
  })

  it('flags Esplora behind ord, as when the two are on different networks', async () => {
    const fetcher = fakeFetcher(healthyRoutes({ esploraHeight: 140 }))
    const health = await checkEndpointHealth(endpoints, 'regtest', fetcher)

    expect(health.problems).toEqual([{ kind: 'esplora-behind', blocksBehind: 10 }])
  })

  it('allows the one block that can be found between reading the two heights', async () => {
    for (const esploraHeight of [149, 151]) {
      const fetcher = fakeFetcher(healthyRoutes({ esploraHeight }))
      const health = await checkEndpointHealth(endpoints, 'regtest', fetcher)

      expect(health.problems).toEqual([])
    }
  })

  it('flags a mainnet Esplora whose tip is too far behind the clock, as a sync would', async () => {
    const mainnetStatus = {
      chain: 'mainnet',
      height: 150,
      inscription_index: true,
      sat_index: true,
    }
    const fetcher = fakeFetcher(healthyRoutes({ esploraHeight: 140, ordStatus: mainnetStatus }))

    vi.useFakeTimers({ toFake: ['Date'], now: (tipMedianTime + 86_400) * 1_000 })

    const health = await checkEndpointHealth(endpoints, 'mainnet', fetcher)

    expect(health.esploraHeight).toBe(140)
    expect(health.problems).toEqual([
      {
        kind: 'esplora-stale',
        message:
          "The newest block Esplora returned from http://esplora is 24 hours behind this computer's clock. Either the server has stopped following the chain, or this computer's clock is wrong.",
      },
      { kind: 'esplora-behind', blocksBehind: 10 },
    ])

    vi.setSystemTime((tipMedianTime + 3_600) * 1_000)

    expect((await checkEndpointHealth(endpoints, 'mainnet', fetcher)).problems).toEqual([
      { kind: 'esplora-behind', blocksBehind: 10 },
    ])
  })

  it('flags a wrong network and a missing sat index', async () => {
    const fetcher = fakeFetcher(
      healthyRoutes({
        ordStatus: {
          chain: 'signet',
          height: 150,
          inscription_index: true,
          sat_index: false,
        },
      }),
    )
    const health = await checkEndpointHealth(endpoints, 'regtest', fetcher)

    expect(health.problems).toEqual([
      { kind: 'wrong-network', expected: 'regtest', actual: 'signet' },
      { kind: 'missing-sat-index' },
    ])
  })

  it('flags a missing inscription index', async () => {
    const fetcher = fakeFetcher(
      healthyRoutes({
        ordStatus: { chain: 'regtest', height: 150, sat_index: true },
      }),
    )
    const health = await checkEndpointHealth(endpoints, 'regtest', fetcher)

    expect(health.problems).toEqual([{ kind: 'missing-inscription-index' }])
  })

  it('reports each unreachable service separately', async () => {
    const fetcher = fakeFetcher({
      'http://esplora/blocks': new TypeError('Failed to fetch'),
      'http://ord/status': { status: 502, body: '' },
    })
    const health = await checkEndpointHealth(endpoints, 'regtest', fetcher)

    expect(health.esploraHeight).toBeNull()
    expect(health.ordHeight).toBeNull()
    expect(health.problems.map((problem) => problem.kind)).toEqual([
      'esplora-unreachable',
      'ord-unreachable',
    ])
  })
})
