import {
  defaultEndpoints,
  historyLength,
  historyPageSize,
  ordWithoutInscriptionsMessage,
} from '@saffron/chain'
import { gapLimit, networks, outpointOf } from '@saffron/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import {
  activeAddressScanState,
  scanMoreActiveAddresses,
} from '../src/background/services/address-scan'
import { setOutpointLocked } from '../src/background/services/coin-control'
import {
  pendingOutpoints,
  recordPendingSpends,
  replacedAfterMilliseconds,
} from '../src/background/services/pending-spends'
import { confirmSend, prepareBitcoinSend } from '../src/background/services/send'
import {
  esploraFailedMessage,
  esploraUnreachableMessage,
  invalidateSync,
  movedCoinsMessage,
  ordFailedMessage,
  ordUnreachableMessage,
  type SyncResult,
  syncActiveWallet,
  tooManyCoinsMessage,
} from '../src/background/services/sync'
import { walletAddresses } from '../src/background/services/wallet-addresses'
import {
  addMnemonicWallet,
  addPrivateKeyWallet,
  removeWallet,
  requireActiveWallet,
} from '../src/background/services/wallets'
import { withReservedReceiveIndexes } from '../src/background/state/address-indexes'
import { loadWalletState, updateAccountState } from '../src/background/state/state-store'
import { accountStateFor } from '../src/background/state/wallet-state'
import { readStorage, sessionFullMessage } from '../src/background/storage/extension-storage'
import { sessionKeys } from '../src/shared/storage-keys'
import { scanLagMilliseconds } from '../src/shared/sync-age'
import type { SeedScanChain, WalletSnapshot } from '../src/shared/wallet-types'
import {
  esploraUrl,
  externalAddress,
  type FakeChain,
  fakeInscriptionId,
  medianTimeAt,
  ordUrl,
} from './fake-chain'
import { call, origin } from './provider-harness'
import {
  activeAccountState,
  asMainnetBuild,
  changeAddressOf,
  mnemonic,
  ordinalsAddress,
  paymentAddress,
  restartServiceWorker,
  send,
  startWallet,
} from './service-setup'
import { enforceSessionQuota, sessionQuotaBytes } from './session-quota'

type RawOutput = Record<string, unknown>

let chain: FakeChain

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function storedSnapshot(): Promise<WalletSnapshot | null> {
  const record = await requireActiveWallet()

  return readStorage<WalletSnapshot>('session', sessionKeys.snapshot(record.id, 'regtest'))
}

function sendMax() {
  return prepareBitcoinSend({
    recipient: externalAddress,
    amount: 'max',
    feeRate: 1,
    pathIndex: null,
    preimages: [],
    coins: null,
  })
}

function answerWithError(server: string, status: number): void {
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    url.startsWith(server)
      ? Promise.resolve(new Response('database is locked', { status }))
      : chain.fetch(url, init),
  )
}

function rewriteOrdOutputs(rewrite: (output: RawOutput) => RawOutput): void {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const response = await chain.fetch(url, init)

    if (!url.endsWith('/outputs')) return response

    return Response.json(((await response.json()) as RawOutput[]).map(rewrite))
  })
}

describe('sync', () => {
  beforeEach(async () => {
    chain = await startWallet()
  })

  it('counts unconfirmed coins as pending, its own change too', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)
    chain.fund(await paymentAddress('change', 0), 30_000n, { confirmed: false })

    const preview = await send('20000')
    const { txid } = await confirmSend(preview.planId)
    const change = preview.outputs.find((output) => output.kind === 'change')

    chain.applyBroadcast(txid)

    const { snapshot } = await syncActiveWallet()

    expect(change?.address).toBe(await paymentAddress('change', 1))
    expect(snapshot.balances).toMatchObject({
      available: '0',
      pending: String(30_000n + BigInt(change?.value ?? 0)),
    })
  })

  it('finds a coin on a later protected address and protects it, plain bitcoin too', async () => {
    const later = await ordinalsAddress(2)
    const outpoint = chain.fund(later, 10_000n)
    const { snapshot } = await syncActiveWallet()

    expect(snapshot.utxos).toMatchObject([
      { outpoint, address: later, role: 'ordinals', protectionReasons: ['ordinals-address'] },
    ])
    expect(snapshot.balances).toMatchObject({ available: '0', protected: '10000' })
    expect((await activeAccountState()).usedOrdinalsIndexes).toEqual([2])
    await expect(sendMax()).rejects.toThrow('Insufficient funds')
  })

  it('finds a later protected address again from the seed alone', async () => {
    chain.fund(await ordinalsAddress(3), 10_000n)
    chain.fund(await ordinalsAddress(0), 5_000n)
    await removeWallet((await requireActiveWallet()).id)
    await addMnemonicWallet({ name: '', mnemonic, passphrase: '' })

    const { snapshot } = await syncActiveWallet()

    expect(snapshot.balances).toMatchObject({ total: '15000', protected: '15000' })
  })

  it('counts a mined coin ord has not indexed yet as pending', async () => {
    chain.fund(await paymentAddress('receive', 0), 10_000n)
    rewriteOrdOutputs((output) => ({ ...output, indexed: false }))

    const { snapshot } = await syncActiveWallet()

    expect(snapshot.balances).toMatchObject({ available: '0', pending: '10000' })
    await expect(sendMax()).rejects.toThrow('Insufficient funds')
  })

  it('counts a coinbase coin as pending until it matures', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n, { coinbase: true })

    const { snapshot } = await syncActiveWallet()

    expect(snapshot.balances).toMatchObject({ available: '0', pending: '50000' })
    await expect(sendMax()).rejects.toThrow('Insufficient funds')
  })

  it('counts a block found during the sync in coin and activity confirmations', async () => {
    const address = await paymentAddress('receive', 0)

    chain.fund(address, 10_000n, { confirmed: false })

    const coinsHold = chain.hold('/utxo')
    const historyHold = chain.hold(`${address}/txs?max_txs=5`)
    const syncing = syncActiveWallet()

    await Promise.all([coinsHold.held, historyHold.held])
    chain.mine()
    coinsHold.release()
    historyHold.release()

    const { snapshot } = await syncing

    expect(snapshot.utxos.map((utxo) => utxo.confirmations)).toEqual([1])
    expect(snapshot.activity.map((entry) => entry.confirmations)).toEqual([1])
    expect(snapshot.balances).toMatchObject({ available: '10000', pending: '0' })
  })

  it('shares one running sync between callers', async () => {
    chain.fund(await paymentAddress('receive', 0), 10_000n)

    const [first, second] = await Promise.all([syncActiveWallet(), syncActiveWallet()])
    const tipRequests = chain.requests.filter((url) => url.endsWith('/blocks'))

    expect(second).toBe(first)
    expect(tipRequests).toHaveLength(1)
  })

  it('batches steady-state gap scans across all three lanes into one request', async () => {
    chain.fund(await paymentAddress('receive', 0), 10_000n)
    await syncActiveWallet()

    const before = chain.requests.length

    invalidateSync()
    await syncActiveWallet()

    const scanRequests = chain.requests
      .slice(before)
      .filter((url) => url.includes('/addresses/txs'))

    expect(scanRequests).toHaveLength(1)
  })

  it('re-reads the first ordinals address if discovery finds a payment that landed after its early read', async () => {
    const ordinals = await ordinalsAddress(0)
    // A first scan asks about each of the three lanes on its own.
    const lanes = Array.from({ length: 3 }, () =>
      chain.hold(`addresses/txs?max_txs=${historyPageSize}`),
    )
    const syncing = syncActiveWallet()

    await Promise.all(lanes.map((lane) => lane.held))
    await vi.waitFor(() =>
      expect(chain.requests.some((url) => url.endsWith(`/address/${ordinals}`))).toBe(true),
    )

    chain.fund(ordinals, 10_000n)

    for (const lane of lanes) lane.release()

    const { snapshot } = await syncing

    expect(snapshot.balances.total).toBe('10000')
  })

  it('counts a coin once when it is spent into the wallet’s change while the scan is under way', async () => {
    const receive = await paymentAddress('receive', 0)
    const coin = chain.fund(receive, 50_000n)

    await syncActiveWallet()
    invalidateSync()

    const before = chain.requests.length
    const discovery = chain.hold(`addresses/txs?max_txs=${historyPageSize}`)
    const syncing = syncActiveWallet()

    await discovery.held
    await vi.waitFor(() =>
      expect(chain.requests.slice(before).some((url) => url.endsWith(`/address/${receive}`))).toBe(
        true,
      ),
    )

    chain.payInMempool(coin, await paymentAddress('change', 0))
    discovery.release()

    const { snapshot } = await syncing

    expect(snapshot.balances.total).toBe('49000')
    expect(snapshot.utxos.map((utxo) => utxo.value)).toEqual(['49000'])
  })

  // A second sync of a wallet with one paid address, whose scan waits until the test lets it end.
  async function syncWithHeldScan(receive: string) {
    chain.fund(receive, 10_000n)
    await syncActiveWallet()
    invalidateSync()

    const before = chain.requests.length
    const discovery = chain.hold(`addresses/txs?max_txs=${historyPageSize}`)
    const syncing = syncActiveWallet()
    const statsReads = () =>
      chain.requests.slice(before).filter((url) => url.endsWith(`/address/${receive}`)).length

    await discovery.held
    await vi.waitFor(() => expect(statsReads()).toBe(1))
    await new Promise((resolve) => setTimeout(resolve, 20))

    return { discovery, syncing, statsReads }
  }

  it('counts a payment that landed while the scan long outlasted the read beside it', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })

    const receive = await paymentAddress('receive', 0)
    const { discovery, syncing } = await syncWithHeldScan(receive)

    vi.advanceTimersByTime(scanLagMilliseconds + 1)
    chain.fund(receive, 5_000n)
    discovery.release()

    const { snapshot } = await syncing

    expect(snapshot.balances.total).toBe('15000')
  })

  it('reads no address again after a scan that ended soon after the read beside it', async () => {
    const receive = await paymentAddress('receive', 0)
    const { discovery, syncing, statsReads } = await syncWithHeldScan(receive)

    discovery.release()
    await syncing

    expect(statsReads()).toBe(1)
  })

  function statsReadsSince(before: number, address: string): number {
    return chain.requests.slice(before).filter((url) => url.endsWith(`/address/${address}`)).length
  }

  async function manualScanWithLateStats(chainName: SeedScanChain, staleReads: number) {
    vi.useFakeTimers({ toFake: ['performance'] })
    await syncActiveWallet()

    const index = gapLimit + 5
    const address =
      chainName === 'ordinals'
        ? await ordinalsAddress(index)
        : await paymentAddress(chainName, index)
    const statsUrl = `${esploraUrl}address/${address}`
    const emptyStats: unknown = await (await chain.fetch(statsUrl)).json()
    chain.fund(address, 50_000n)

    let statsReads = 0
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (url === statsUrl) {
        statsReads += 1
        if (statsReads <= staleReads) return Promise.resolve(Response.json(emptyStats))
      }
      return chain.fetch(url, init)
    })
    return { scan: scanMoreActiveAddresses(), statsReads: () => statsReads }
  }

  it.each(['receive', 'change', 'ordinals'] as const)(
    'rereads a manually discovered %s address whose first stats missed the payment',
    async (chainName) => {
      const { scan, statsReads } = await manualScanWithLateStats(chainName, 1)
      const result = await scan

      expect(result.foundSats).toBe('50000')
      expect(result.snapshot?.balances.total).toBe('50000')
      expect(statsReads()).toBe(2)
    },
  )

  it('reads a manually discovered address once when its stats already show the payment', async () => {
    const { scan, statsReads } = await manualScanWithLateStats('receive', 0)

    expect((await scan).foundSats).toBe('50000')
    expect(statsReads()).toBe(1)
  })

  it.each(['utxo', `txs?max_txs=${historyPageSize}`])(
    'rereads an empty %s response for a manually discovered address with mempool activity',
    async (route) => {
      vi.useFakeTimers({ toFake: ['performance'] })
      await syncActiveWallet()
      const address = await paymentAddress('receive', gapLimit + 5)
      const confirmedOutpoint = chain.fund(address, 50_000n)
      const mempoolTxid = chain.payInMempool(confirmedOutpoint, address)
      const delayed = `${esploraUrl}address/${address}/${route}`
      let reads = 0
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
        if (url === delayed && ++reads === 1) return Promise.resolve(Response.json([]))
        return chain.fetch(url, init)
      })

      const result = await scanMoreActiveAddresses()
      expect(result.foundSats).toBe('49000')
      expect(result.snapshot?.balances).toMatchObject({ total: '49000', pending: '49000' })
      expect(result.snapshot?.activity.map(({ txid }) => txid)).toContain(mempoolTxid)
      expect(reads).toBe(2)
    },
  )

  it('keeps the snapshot and scan position when the right coin count has the wrong value', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    await syncActiveWallet()
    const before = await activeAddressScanState()
    const previousSnapshot = await storedSnapshot()
    const address = await paymentAddress('receive', gapLimit + 5)
    chain.fund(address, 50_000n)
    const coinList = `${esploraUrl}address/${address}/utxo`
    let reads = 0
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await chain.fetch(url, init)
      if (url !== coinList) return response
      reads += 1
      const coins = (await response.json()) as RawOutput[]
      return Response.json(coins.map((coin) => ({ ...coin, value: 40_000 })))
    })

    await expect(scanMoreActiveAddresses()).rejects.toThrow(movedCoinsMessage)
    expect(reads).toBe(2)
    expect(await storedSnapshot()).toEqual(previousSnapshot)
    expect((await activeAccountState()).usedReceiveIndexes).toEqual([])
    expect(await activeAddressScanState()).toEqual(before)
  })

  async function previousAddressReads(address: string) {
    const stale = new Map<string, Response>()
    for (const path of ['', '/utxo', `/txs?max_txs=${historyPageSize}`]) {
      const url = `${esploraUrl}address/${address}${path}`
      stale.set(url, await chain.fetch(url))
    }
    return (url: string, init?: RequestInit) => stale.get(url)?.clone() ?? chain.fetch(url, init)
  }

  it.each([
    { index: 25, change: 'spend', expected: '0' },
    { index: 44, change: 'spend', expected: '1000' },
    { index: 25, change: 'second deposit', expected: '80000' },
  ])(
    'rejects reads that missed a $change at receive index $index',
    async ({ index, change, expected }) => {
      await syncActiveWallet()
      const before = await activeAddressScanState()
      const previousSnapshot = await storedSnapshot()
      if (index === 44) chain.fund(await paymentAddress('receive', 25), 1_000n)
      const address = await paymentAddress('receive', index)
      const coin = chain.fund(address, 50_000n)
      const stale = await previousAddressReads(address)
      if (change === 'spend') chain.spend(coin)
      else chain.fund(address, 30_000n)
      vi.stubGlobal('fetch', stale)

      await expect(scanMoreActiveAddresses()).rejects.toThrow(movedCoinsMessage)
      expect(await storedSnapshot()).toEqual(previousSnapshot)
      expect((await activeAccountState()).usedReceiveIndexes).toEqual([])
      expect(await activeAddressScanState()).toEqual(before)

      vi.stubGlobal('fetch', chain.fetch)
      const result = await scanMoreActiveAddresses()
      expect(result.found.receive).toEqual(index === 44 ? [25, 44] : [25])
      expect(result.foundSats).toBe(expected)
    },
  )

  it.each(['all reads', 'coin list'])(
    'rejects a pending inscription payment already seen confirmed (stale data: %s)',
    async (staleData) => {
      await syncActiveWallet()
      const address = await paymentAddress('receive', 25)
      const coin = chain.fund(address, 50_000n, { confirmed: false })
      chain.inscribe(coin, fakeInscriptionId('deposit'))
      const stale = await previousAddressReads(address)
      chain.mine()
      if (staleData === 'all reads') {
        vi.stubGlobal('fetch', stale)
      } else {
        chain.fund(address, 1_000n, { confirmed: false })
        const url = `${esploraUrl}address/${address}/utxo`
        const coins = (await (await chain.fetch(url)).json()) as RawOutput[]
        const pending = coins.map((output) => ({ ...output, status: { confirmed: false } }))
        vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
          input === url ? Response.json(pending) : chain.fetch(input, init),
        )
      }

      await expect(scanMoreActiveAddresses()).rejects.toThrow(movedCoinsMessage)
      vi.stubGlobal('fetch', chain.fetch)
      expect((await scanMoreActiveAddresses()).foundInscriptions).toBe(1)
    },
  )

  it('checks both wallet addresses when a discovered deposit pays an already tracked address too', async () => {
    const known = await paymentAddress('receive', 0)
    const discovered = await paymentAddress('receive', 25)
    chain.fund(known, 50_000n)
    await syncActiveWallet()
    const statsUrl = `${esploraUrl}address/${known}`
    const staleStats = await chain.fetch(statsUrl)
    chain.payIn(
      [
        { address: known, value: 30_000n },
        { address: discovered, value: 5_000n },
      ],
      true,
    )
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url === statsUrl ? staleStats.clone() : chain.fetch(url, init),
    )

    await expect(scanMoreActiveAddresses()).rejects.toThrow(movedCoinsMessage)
    vi.stubGlobal('fetch', chain.fetch)
    expect((await scanMoreActiveAddresses()).snapshot?.balances.total).toBe('85000')
  })

  it.each([45, 65])(
    'recognizes a payment to receive %i and change in an earlier manual batch',
    async (index) => {
      await syncActiveWallet()
      const first = await scanMoreActiveAddresses()
      expect(first.checked.change).toEqual({ start: 20, end: 39 })
      expect(first.found.change).toEqual([])

      if (index === 65) chain.fund(await paymentAddress('receive', 45), 1_000n)
      const txid = chain.payIn(
        [
          { address: await paymentAddress('receive', index), value: 10_000n },
          { address: await paymentAddress('change', 25), value: 90_000n },
        ],
        true,
      )
      await restartServiceWorker()
      const scans = await import('../src/background/services/address-scan')
      const scan = await scans.scanMoreActiveAddresses()

      const total = index === 65 ? '101000' : '100000'
      expect(scan.snapshot?.balances.total).toBe(total)
      expect(scan.snapshot?.activity.find((entry) => entry.txid === txid)?.netValue).toBe('100000')
      expect(scan.found.receive).toEqual(index === 65 ? [45, 65] : [45])
      expect(scan.found.change).toEqual([25])
      expect(scan.foundSats).toBe(total)
      const restarted = await restartServiceWorker()
      expect((await restarted.syncActiveWallet()).snapshot.balances.total).toBe(total)
    },
  )

  it.each([0, 65])(
    'recovers earlier change from the per-address history at receive index %i',
    async (index) => {
      const source = await paymentAddress('receive', index)
      const change = await paymentAddress('change', 25)
      const opening = chain.fund(source, 90_000n)
      chain.fund(await paymentAddress('receive', 45), 10_000n)
      await syncActiveWallet()
      const empty = await scanMoreActiveAddresses()
      expect(empty.checked.change).toEqual({ start: 20, end: 39 })
      expect(empty.snapshot).toBeNull()

      const transfer = () => {
        const txid = chain.payInMempool(opening, change)
        chain.mine()
        return txid
      }
      // Index 65 is discovered during the follow-up. Its transfer arrives after the bulk query.
      let txid = index === 0 ? transfer() : undefined
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
        if (txid === undefined && url === `${esploraUrl}address/${source}`) txid = transfer()
        return chain.fetch(url, init)
      })
      const result = await scanMoreActiveAddresses()

      expect(result.snapshot?.balances.total).toBe('99000')
      expect(result.snapshot?.activity.find((entry) => entry.txid === txid)?.netValue).toBe('-1000')
      expect(result.found.change).toEqual([25])
      expect(result.found.receive).toEqual(index === 0 ? [45] : [45, 65])
      expect((await activeAccountState()).usedChangeIndexes).toEqual([25])
    },
  )

  it('keeps a recovered protected coin and discovers nearby payments with a bounded regular scan', async () => {
    await syncActiveWallet()
    await scanMoreActiveAddresses()
    chain.fund(await ordinalsAddress(45), 5_000n)
    const recovered = await scanMoreActiveAddresses()
    expect(recovered.found.ordinals).toEqual([45])

    const regularBatches: string[][] = []
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (url.startsWith(`${esploraUrl}addresses/txs?`)) {
        regularBatches.push(JSON.parse(String(init?.body)) as string[])
      }
      return chain.fetch(url, init)
    })
    expect((await syncActiveWallet()).snapshot.balances.total).toBe('5000')
    expect(regularBatches.map((batch) => batch.length)).toEqual([4 * gapLimit])
    chain.fund(await ordinalsAddress(63), 7_000n)
    expect((await syncActiveWallet()).snapshot.balances.total).toBe('12000')
  })

  it('includes both outputs when a later bulk query misses one of the wallet addresses', async () => {
    await syncActiveWallet()
    const earlier = await paymentAddress('receive', 3)
    const farther = await paymentAddress('receive', 25)
    chain.payIn(
      [
        { address: earlier, value: 30_000n },
        { address: farther, value: 5_000n },
      ],
      true,
    )
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (url.startsWith(`${esploraUrl}addresses/txs?`) && String(init?.body).includes(earlier)) {
        return Response.json([])
      }
      return chain.fetch(url, init)
    })

    const result = await scanMoreActiveAddresses()
    expect(result.found.receive).toEqual([3, 25])
    expect(result.snapshot?.balances.total).toBe('35000')
  })

  it.each([
    { lane: 'receive', index: 3 },
    { lane: 'change', index: 19 },
    { lane: 'change', index: 38 },
  ] as const)(
    'includes a later payment to already checked $lane index $index',
    async ({ lane, index }) => {
      await syncActiveWallet()
      chain.fund(await paymentAddress('receive', 25), 1_000n)
      chain.fund(await paymentAddress('receive', 44), 2_000n)
      const earlier = await paymentAddress(lane, index)
      const farther = await paymentAddress('receive', 55)
      const beyond = await paymentAddress(lane, index + gapLimit)
      let paid = false
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
        if (
          !paid &&
          url.startsWith(`${esploraUrl}addresses/txs?`) &&
          String(init?.body).includes(farther)
        ) {
          paid = true
          chain.payIn(
            [
              { address: earlier, value: 30_000n },
              { address: farther, value: 5_000n },
            ],
            true,
          )
          if (lane === 'change') chain.fund(beyond, 9_000n)
        }
        return chain.fetch(url, init)
      })

      const result = await scanMoreActiveAddresses()
      expect(paid).toBe(true)
      expect(result.found.receive).toEqual(lane === 'receive' ? [3, 25, 44, 55] : [25, 44, 55])
      expect(result.found.change).toEqual(lane === 'change' ? [index, index + gapLimit] : [])
      expect(result.snapshot?.balances.total).toBe(lane === 'receive' ? '38000' : '47000')
    },
  )

  it('counts a discovered payment that newer deposits pushed beyond the history limit', async () => {
    await syncActiveWallet()
    const address = await paymentAddress('receive', 25)
    chain.fund(address, 50_000n)
    const stats = chain.hold(`address/${address}`)
    const scan = scanMoreActiveAddresses()
    await stats.held

    chain.mine()
    for (let index = 0; index < historyLength; index++) chain.fund(address, 1_000n)
    stats.release()

    expect((await scan).foundSats).toBe((50_000n + BigInt(historyLength) * 1_000n).toString())
  })

  it('keeps the scan position when two stats reads miss a manually discovered payment', async () => {
    const { scan, statsReads } = await manualScanWithLateStats('receive', 2)

    await expect(scan).rejects.toThrow(movedCoinsMessage)
    expect(statsReads()).toBe(2)
    expect((await activeAddressScanState()).chains.receive.next?.start).toBe(gapLimit)
    expect((await activeAccountState()).usedReceiveIndexes).toEqual([])
  })

  it('rejects an incomplete balance when gap extension finds a payment missing from its stats', async () => {
    await syncActiveWallet()
    const before = await activeAddressScanState()
    const previousSnapshot = await storedSnapshot()
    const first = await paymentAddress('receive', 25)
    const farther = await paymentAddress('receive', 44)
    const statsUrl = `${esploraUrl}address/${farther}`
    const emptyStats: unknown = await (await chain.fetch(statsUrl)).json()
    chain.fund(first, 50_000n)
    chain.fund(farther, 30_000n)

    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url === statsUrl ? Promise.resolve(Response.json(emptyStats)) : chain.fetch(url, init),
    )

    await expect(scanMoreActiveAddresses()).rejects.toThrow(movedCoinsMessage)
    expect(await storedSnapshot()).toEqual(previousSnapshot)
    expect((await activeAccountState()).usedReceiveIndexes).toEqual([])
    expect(await activeAddressScanState()).toEqual(before)

    vi.stubGlobal('fetch', chain.fetch)
    const result = await scanMoreActiveAddresses()
    expect(result.checked.receive).toEqual({ start: 20, end: 39 })
    expect(result.found.receive).toEqual([25, 44])
    expect(result.foundSats).toBe('80000')
    expect(result.snapshot?.balances.total).toBe('80000')
    expect((await activeAccountState()).usedReceiveIndexes).toEqual([25, 44])
  })

  it('reads each address once after a send, its change with the addresses known used', async () => {
    const receive = await paymentAddress('receive', 0)

    chain.fund(receive, 100_000n)

    const preview = await send('20000')
    const { txid } = await confirmSend(preview.planId)
    const change = preview.outputs.find((output) => output.kind === 'change')

    chain.applyBroadcast(txid)

    const before = chain.requests.length
    const { snapshot } = await syncActiveWallet()

    expect(change?.address).toBe(await paymentAddress('change', 0))
    expect(statsReadsSince(before, receive)).toBe(1)
    expect(statsReadsSince(before, await paymentAddress('change', 0))).toBe(1)
    expect(snapshot.balances.total).toBe(change?.value)
    expect(snapshot.activity.map((entry) => entry.txid)).toContain(txid)
  })

  it('reads every address again when the scan finds a send’s change that its own read had not', async () => {
    const receive = await paymentAddress('receive', 0)
    const changeAddress = await paymentAddress('change', 0)

    chain.fund(receive, 100_000n)

    const preview = await send('20000')
    const { txid } = await confirmSend(preview.planId)
    const change = preview.outputs.find((output) => output.kind === 'change')
    const before = chain.requests.length
    const discovery = chain.hold(`addresses/txs?max_txs=${historyPageSize}`)
    const syncing = syncActiveWallet()

    await discovery.held
    await vi.waitFor(() => expect(statsReadsSince(before, changeAddress)).toBe(1))

    chain.applyBroadcast(txid)
    discovery.release()

    const { snapshot } = await syncing

    expect(statsReadsSince(before, receive)).toBe(2)
    expect(statsReadsSince(before, changeAddress)).toBe(2)
    expect(snapshot.balances.total).toBe(change?.value)
  })

  it('reads a change address a broadcast took no longer once a sync finds a later one used', async () => {
    const receive = await paymentAddress('receive', 0)

    chain.fund(receive, 100_000n)
    chain.fund(receive, 90_000n)

    const dropped = await send('20000')

    await confirmSend(dropped.planId)

    const sent = await send('30000')
    const { txid } = await confirmSend(sent.planId)

    chain.applyBroadcast(txid)
    await syncActiveWallet()
    invalidateSync()

    const before = chain.requests.length

    await syncActiveWallet()

    expect(changeAddressOf(sent)).toBe(await paymentAddress('change', 1))
    expect(statsReadsSince(before, await paymentAddress('change', 0))).toBe(0)
    expect(statsReadsSince(before, await paymentAddress('change', 1))).toBe(1)
  })

  it('counts a payment that landed while one address answered slowly, though the scan ended right after', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })

    const receive = await paymentAddress('receive', 0)
    const slowAddress = await paymentAddress('receive', 1)

    chain.fund(receive, 10_000n)
    chain.fund(slowAddress, 10_000n)
    await syncActiveWallet()
    invalidateSync()

    // The first address has answered, as it stood, when it is paid. The read beside the scan ends
    // only once the slow one answers, long after, and the scan right after that.
    const discovery = chain.hold(`addresses/txs?max_txs=${historyPageSize}`)
    const slow = chain.hold(`/address/${slowAddress}`)
    const syncing = syncActiveWallet()

    await Promise.all([discovery.held, slow.held])
    await new Promise((resolve) => setTimeout(resolve, 20))
    vi.advanceTimersByTime(scanLagMilliseconds + 1)
    chain.fund(receive, 5_000n)
    slow.release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    discovery.release()

    const { snapshot } = await syncing

    expect(snapshot.balances.total).toBe('25000')
  })

  it('counts a coin once when it moves between two used addresses while one of them answers slowly', async () => {
    const source = await paymentAddress('receive', 0)
    const destination = await paymentAddress('receive', 1)
    const coin = chain.fund(source, 50_000n)

    chain.fund(destination, 10_000n)
    await syncActiveWallet()
    invalidateSync()

    // The source has answered, as it stood, when the coin moves. The destination answers after.
    const discovery = chain.hold(`addresses/txs?max_txs=${historyPageSize}`)
    const slow = chain.hold(`/address/${destination}`)
    const syncing = syncActiveWallet()

    await Promise.all([discovery.held, slow.held])
    chain.payInMempool(coin, destination)
    slow.release()
    await vi.waitFor(() =>
      expect(chain.requests.at(-1)).toMatch(new RegExp(`/address/${destination}/`)),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    discovery.release()

    const { snapshot } = await syncing

    expect(snapshot.balances.total).toBe('59000')
  })

  it('counts a payment once when it is replaced while one of the addresses it pays answers slowly', async () => {
    const first = await paymentAddress('receive', 0)
    const second = await paymentAddress('receive', 1)
    const payerCoin = chain.fund(externalAddress, 50_000n)
    const original = chain.payInMempool(payerCoin, first)

    chain.fund(second, 10_000n, { confirmed: false })
    await syncActiveWallet()
    invalidateSync()

    // The first address has answered, with the payment as it was, when the payer replaces it with
    // one to the second address, which answers after.
    const slowCoins = chain.hold(`/address/${second}/utxo`)
    const slowHistory = chain.hold(`/address/${second}/txs?max_txs=${historyPageSize}`)
    const syncing = syncActiveWallet()

    await Promise.all([slowCoins.held, slowHistory.held])
    await vi.waitFor(() =>
      expect(chain.requests.filter((url) => url.includes(`/address/${first}/`))).toHaveLength(4),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    chain.drop(original)
    chain.payInMempool(payerCoin, second)
    slowCoins.release()
    slowHistory.release()

    const { snapshot } = await syncing

    expect(snapshot.balances.total).toBe('59000')
  })

  it("counts a replaced payment once when the wallet had spent the original's coin on", async () => {
    const first = await paymentAddress('receive', 0)
    const second = await paymentAddress('receive', 1)
    const third = await paymentAddress('receive', 2)
    const payerCoin = chain.fund(externalAddress, 50_000n)
    const original = chain.payInMempool(payerCoin, first)
    const child = chain.payInMempool(`${original}:0`, third)

    chain.fund(second, 10_000n, { confirmed: false })
    await syncActiveWallet()
    invalidateSync()

    // The third address has answered, with the coin the child paid it, when the payer replaces
    // the original, and the child with it, by a payment to the second address, which answers
    // after. Only the original, whose coin the child spent, says the two can't both stand.
    const slowCoins = chain.hold(`/address/${second}/utxo`)
    const slowHistory = chain.hold(`/address/${second}/txs?max_txs=${historyPageSize}`)
    const syncing = syncActiveWallet()

    await Promise.all([slowCoins.held, slowHistory.held])
    await vi.waitFor(() =>
      expect(chain.requests.filter((url) => url.includes(`/address/${third}/`))).toHaveLength(4),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    chain.drop(child)
    chain.drop(original)
    chain.payInMempool(payerCoin, second)
    slowCoins.release()
    slowHistory.release()

    const { snapshot } = await syncing

    expect(snapshot.balances.total).toBe('59000')
  })

  it('reads an address anew once a server that was behind listed a spent coin of the value it holds now', async () => {
    const receive = await paymentAddress('receive', 0)
    const spent = chain.fund(receive, 50_000n)
    const listedBefore: unknown = await (
      await chain.fetch(`${esploraUrl}address/${receive}/utxo`)
    ).json()

    chain.spend(spent)

    const held = chain.fund(receive, 50_000n)
    const answers = { stale: 1 }

    // The stale list agrees with the address's stats: one coin, of the value they count.
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (answers.stale === 0 || !url.endsWith(`address/${receive}/utxo`)) {
        return chain.fetch(url, init)
      }

      answers.stale -= 1

      return Promise.resolve(Response.json(listedBefore))
    })

    const { snapshot } = await syncActiveWallet()

    expect(snapshot.utxos.map(({ outpoint }) => outpoint)).toEqual([held])
  })

  it('reads an address anew once its last read lists a transaction the chain no longer holds, which spent a coin', async () => {
    const source = await paymentAddress('receive', 0)
    const destination = await paymentAddress('receive', 1)
    const coin = chain.fund(source, 50_000n)
    const transfer = chain.payInMempool(coin, destination)

    chain.mine()
    await syncActiveWallet()
    invalidateSync()

    // A reorganisation leaves the transfer out and holds another payment of its value to the
    // destination, so the destination's stats are as they were and its last read agrees with them.
    chain.drop(transfer)
    chain.fund(destination, 49_000n)

    expect((await syncActiveWallet()).snapshot.balances.total).toBe('99000')
  })

  it('reads an address anew once its last read lists a payment the chain no longer holds, which another payment replaced', async () => {
    const first = await paymentAddress('receive', 0)
    const second = await paymentAddress('receive', 1)
    const payerCoin = chain.fund(externalAddress, 50_000n)
    const original = chain.payInMempool(payerCoin, first)

    chain.fund(second, 10_000n)
    chain.mine()
    await syncActiveWallet()
    invalidateSync()

    // A reorganisation leaves the payment out and holds another of its value to the first
    // address, whose stats are as they were, and the payer's coin goes to the second address.
    chain.drop(original)

    const held = chain.fund(first, 49_000n)
    const replacement = chain.payInMempool(payerCoin, second)
    const { snapshot } = await syncActiveWallet()
    const outpoints = snapshot.utxos.map(({ outpoint }) => outpoint)

    expect(outpoints).toContain(held)
    expect(outpoints).toContain(`${replacement}:0`)
    expect(outpoints).not.toContain(`${original}:0`)
  })

  it('counts a moved coin once when the address it reached lists fifty transactions without it', async () => {
    const source = await paymentAddress('receive', 0)
    const destination = await paymentAddress('receive', 1)
    const coin = chain.fund(source, 50_000n)

    for (let payment = 0; payment < historyLength; payment += 1) {
      chain.fund(destination, 1_000n, { confirmed: false })
    }

    await syncActiveWallet()
    invalidateSync()

    // The source has answered, as it stood, when the coin moves. The destination answers after,
    // with the coin it was paid, and its history is full of the payments before it.
    const before = chain.requests.length
    const discovery = chain.hold(`addresses/txs?max_txs=${historyPageSize}`)
    const slow = chain.hold(`/address/${destination}`)
    const syncing = syncActiveWallet()

    await Promise.all([discovery.held, slow.held])
    chain.payInMempool(coin, destination)
    slow.release()
    await vi.waitFor(() =>
      expect(chain.requests.at(-1)).toMatch(new RegExp(`/address/${destination}/`)),
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    discovery.release()

    const { snapshot } = await syncing

    expect(snapshot.balances.total).toBe('99000')
    expect(
      chain.requests.slice(before).filter((url) => url.includes('txs/outspends')),
    ).toHaveLength(2)
  })

  it('asks which coins are spent only when a new coin was paid by a transaction no read lists', async () => {
    const receive = await paymentAddress('receive', 0)
    const asked = () => chain.requests.filter((url) => url.includes('txs/outspends')).length

    for (let payment = 0; payment <= historyLength; payment += 1) chain.fund(receive, 1_000n)

    // The address's history lists fifty of its fifty-one payments, and no last read says the coin
    // of the other is an old one.
    expect((await syncActiveWallet()).snapshot.balances.total).toBe('51000')
    expect(asked()).toBe(2)

    // The next payment is in a newer block, so the history lists it, and the old coins are known.
    invalidateSync()
    chain.mine()
    chain.fund(receive, 1_000n)

    expect((await syncActiveWallet()).snapshot.balances.total).toBe('52000')
    expect(asked()).toBe(2)
  })

  it('reads an address anew once it holds a coin of a replaced payment that its full history leaves out', async () => {
    const first = await paymentAddress('receive', 0)
    const source = await paymentAddress('receive', 1)
    const third = await paymentAddress('receive', 2)
    const coin = chain.fund(source, 50_000n)
    const original = chain.payInMempool(coin, first)

    chain.mine()

    // A later block's payments fill the first address's history, which lists the payment no more.
    for (let payment = 0; payment < historyLength; payment += 1) {
      chain.fund(first, 1_000n, { confirmed: false })
    }

    chain.mine()
    await syncActiveWallet()
    invalidateSync()

    // A reorganisation leaves the payment out, holds another of its value at the first address,
    // and spends the coin to a third one, so the first two addresses' stats are as they were. The
    // source's last read lists the payment and the third address's read what replaced it. The
    // first address's last read lists neither, only the coin the payment paid.
    chain.drop(original)

    const held = chain.fund(first, 49_000n)
    const replacement = chain.payInMempool(coin, third)

    chain.mine()

    const { snapshot } = await syncActiveWallet()
    const outpoints = snapshot.utxos.map(({ outpoint }) => outpoint)

    expect(outpoints).toContain(held)
    expect(outpoints).toContain(`${replacement}:0`)
    expect(outpoints).not.toContain(`${original}:0`)
  })

  it('asks which coins are spent again after a sync that failed once it had checked them', async () => {
    const receive = await paymentAddress('receive', 0)
    const asked = () => chain.requests.filter((url) => url.includes('txs/outspends')).length

    for (let payment = 0; payment <= historyLength; payment += 1) chain.fund(receive, 1_000n)

    // The reads agree, and ord fails after: no sync counted the coins, so they stay new.
    chain.setOrdDown(true)
    await expect(syncActiveWallet()).rejects.toThrow(ordUnreachableMessage)

    expect(asked()).toBe(2)

    chain.setOrdDown(false)
    invalidateSync()

    expect((await syncActiveWallet()).snapshot.balances.total).toBe('51000')
    expect(asked()).toBe(4)

    invalidateSync()
    await syncActiveWallet()

    expect(asked()).toBe(4)
  })

  it('asks which coins are spent again after a sync that failed reading their inscriptions', async () => {
    const receive = await paymentAddress('receive', 0)
    const asked = () => chain.requests.filter((url) => url.includes('txs/outspends')).length
    let coin = ''

    for (let payment = 0; payment <= historyLength; payment += 1) coin = chain.fund(receive, 1_000n)

    chain.inscribe(coin, fakeInscriptionId('unread'))

    // ord answers which coins hold inscriptions, and fails once asked about the one it named.
    const details = chain.hold('/inscriptions')
    const syncing = syncActiveWallet()

    await details.held
    chain.setOrdDown(true)
    details.release()

    await expect(syncing).rejects.toThrow(ordUnreachableMessage)
    expect(asked()).toBe(2)

    chain.setOrdDown(false)
    invalidateSync()
    await syncActiveWallet()

    expect(asked()).toBe(4)
  })

  it('fails when the read made once more lists a payment beside one that replaced it, which the first read did not', async () => {
    const first = await paymentAddress('receive', 0)
    const second = await paymentAddress('receive', 1)
    const third = await paymentAddress('receive', 2)
    const payerCoin = chain.fund(externalAddress, 50_000n)
    const original = chain.payInMempool(payerCoin, first)
    const moving = chain.fund(second, 10_000n)

    chain.fund(third, 5_000n)
    chain.mine()
    await syncActiveWallet()
    invalidateSync()

    // The first two addresses have answered when a coin moves from the second to the third, which
    // answers after, so the second and the third are read anew. Meanwhile a reorganisation leaves
    // the payment to the first address out and holds another of its value there, so that address's
    // stats are as they were, and the payer's coin goes to the second address. Only the read made
    // once more lists that payment, beside the one it replaced in the first address's last read.
    const discovery = chain.hold(`addresses/txs?max_txs=${historyPageSize}`)
    const slow = chain.hold(`/address/${third}`)
    const syncing = syncActiveWallet()

    await Promise.all([discovery.held, slow.held])
    chain.payInMempool(moving, third)
    chain.drop(original)

    const held = chain.fund(first, 49_000n)
    const replacement = chain.payInMempool(payerCoin, second)

    slow.release()
    await vi.waitFor(() => expect(chain.requests.at(-1)).toMatch(new RegExp(`/address/${third}/`)))
    await new Promise((resolve) => setTimeout(resolve, 20))
    discovery.release()

    await expect(syncing).rejects.toThrow(movedCoinsMessage)
    invalidateSync()

    const { snapshot } = await syncActiveWallet()
    const outpoints = snapshot.utxos.map(({ outpoint }) => outpoint)

    expect(outpoints).toContain(held)
    expect(outpoints).toContain(`${replacement}:0`)
    expect(outpoints).not.toContain(`${original}:0`)
  })

  it('fails rather than count a coin the server still lists once a transaction it lists spent it', async () => {
    const source = await paymentAddress('receive', 0)
    const destination = await paymentAddress('receive', 1)
    const coin = chain.fund(source, 50_000n)

    chain.fund(destination, 10_000n)
    await syncActiveWallet()
    invalidateSync()

    const listed: unknown = await (await chain.fetch(`${esploraUrl}address/${source}/utxo`)).json()
    const before = chain.requests.length

    chain.payInMempool(coin, destination)
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url.endsWith(`address/${source}/utxo`)
        ? Promise.resolve(Response.json(listed))
        : chain.fetch(url, init),
    )

    await expect(syncActiveWallet()).rejects.toThrow(movedCoinsMessage)
    // The read beside the scan, and the one more after it listed the spent coin.
    expect(
      chain.requests.slice(before).filter((url) => url.endsWith(`/address/${source}`)),
    ).toHaveLength(2)
  })

  it('fails rather than count a spent coin the next read still lists, where no history lists the transfer', async () => {
    const source = await paymentAddress('receive', 0)
    const destination = await paymentAddress('receive', 1)
    const coin = chain.fund(source, 50_000n)

    for (let payment = 0; payment < historyLength; payment += 1) {
      chain.fund(source, 1_000n, { confirmed: false })
      chain.fund(destination, 1_000n, { confirmed: false })
    }

    await syncActiveWallet()
    invalidateSync()

    // Both addresses list fifty transactions without the transfer, and a server that is behind
    // goes on listing the coin it spent. Only Esplora's word that the coin is spent says so, and
    // the coin the transfer paid stays new, so every read is asked of it until one is counted.
    const listed: unknown = await (await chain.fetch(`${esploraUrl}address/${source}/utxo`)).json()

    chain.payInMempool(coin, destination)
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url.endsWith(`address/${source}/utxo`)
        ? Promise.resolve(Response.json(listed))
        : chain.fetch(url, init),
    )

    await expect(syncActiveWallet()).rejects.toThrow(movedCoinsMessage)
    invalidateSync()
    await expect(syncActiveWallet()).rejects.toThrow(movedCoinsMessage)

    vi.stubGlobal('fetch', chain.fetch)
    invalidateSync()

    expect((await syncActiveWallet()).snapshot.balances.total).toBe('149000')

    // The coin has been counted, so the next sync asks Esplora about no coin's spender.
    const before = chain.requests.length

    invalidateSync()
    await syncActiveWallet()

    expect(chain.requests.slice(before).filter((url) => url.includes('txs/outspends'))).toEqual([])
  })

  it('never reuses or stores a sync that read locks before they changed', async () => {
    const locked = chain.fund(await paymentAddress('receive', 0), 50_000n)

    chain.fund(await paymentAddress('receive', 0), 40_000n)
    await syncActiveWallet()

    const hold = chain.hold('/outputs')
    const staleSync = syncActiveWallet()

    await hold.held
    await setOutpointLocked(locked, true)
    hold.release()

    const { snapshot } = await staleSync
    const storedUtxo = (await storedSnapshot())?.utxos.find((utxo) => utxo.outpoint === locked)
    const returnedUtxo = snapshot.utxos.find((utxo) => utxo.outpoint === locked)

    expect(storedUtxo?.protectionReasons).toEqual(['user-locked'])
    expect(returnedUtxo?.protectionReasons).toEqual(['user-locked'])
    expect((await sendMax()).inputs.map((input) => input.outpoint)).not.toContain(locked)
  })

  it('saves a lock even when the sync after it fails', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 10_000n)

    chain.setOrdDown(true)
    await setOutpointLocked(coin, true)

    expect((await activeAccountState()).lockedOutpoints).toEqual([coin])
    await expect(syncActiveWallet()).rejects.toThrow(ordUnreachableMessage)
  })

  it('stores no sync invalidated while it records used indexes', async () => {
    chain.fund(await paymentAddress('receive', 0), 10_000n)

    const originalSet = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local)
    let releaseWrite = () => {}
    const writeHeld = new Promise<void>((markHeld) => {
      vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementationOnce(async (items) => {
        markHeld()
        await new Promise<void>((release) => {
          releaseWrite = release
        })

        return originalSet(items)
      })
    })
    const syncing = syncActiveWallet()

    await writeHeld
    invalidateSync()

    const retryHold = chain.hold('/outputs')

    releaseWrite()
    await retryHold.held

    expect(await storedSnapshot()).toBeNull()

    retryHold.release()
    await syncing

    expect(await storedSnapshot()).not.toBeNull()
  })

  it('never selects coins a send spent while an older sync was running', async () => {
    const spent = chain.fund(await paymentAddress('receive', 0), 50_000n)

    chain.fund(await paymentAddress('receive', 0), 40_000n)

    const first = await send('10000')
    const hold = chain.hold('/outputs')
    const staleSync = syncActiveWallet()

    await hold.held
    await confirmSend(first.planId)
    hold.release()
    await staleSync

    expect(first.inputs.map((input) => input.outpoint)).toEqual([spent])
    expect((await sendMax()).inputs.map((input) => input.outpoint)).not.toContain(spent)
  })

  it('picks the next change index when a send reserves one during its sync', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)
    chain.fund(await paymentAddress('receive', 0), 40_000n)

    const first = await send('10000')

    invalidateSync()

    const hold = chain.hold('/outputs')
    const secondPrepare = send('10000')

    await hold.held
    await confirmSend(first.planId)
    hold.release()

    const second = await secondPrepare

    expect(changeAddressOf(first)).toBe(await paymentAddress('change', 0))
    expect(changeAddressOf(second)).toBe(await paymentAddress('change', 1))
  })

  it('leaves nothing behind for a wallet removed while it was syncing', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const record = await requireActiveWallet()
    const hold = chain.hold('/outputs')
    const sync = syncActiveWallet()

    await hold.held
    await removeWallet(record.id)
    hold.release()
    await sync.catch(() => undefined)

    const accountStateKeys = Object.keys((await loadWalletState()).accountStates)

    expect(await readStorage('session', sessionKeys.snapshot(record.id, 'regtest'))).toBeNull()
    expect(accountStateKeys.filter((key) => key.startsWith(record.id))).toEqual([])
  })
})

describe('a failing server', () => {
  beforeEach(async () => {
    chain = await startWallet()
    chain.fund(await paymentAddress('receive', 0), 10_000n)
  })

  it.each<[string, () => void, string]>([
    ['Esplora is unreachable', () => chain.setEsploraDown(true), esploraUnreachableMessage],
    ['ord is unreachable', () => chain.setOrdDown(true), ordUnreachableMessage],
    ['Esplora answers an HTTP error', () => answerWithError(esploraUrl, 400), esploraFailedMessage],
    ['ord answers an HTTP error', () => answerWithError(ordUrl, 500), ordFailedMessage],
    [
      'ord runs without the inscription index',
      () => chain.disableInscriptionIndex(),
      ordWithoutInscriptionsMessage,
    ],
    [
      'ord answers malformed outputs',
      () => rewriteOrdOutputs((output) => ({ ...output, inscriptions: 'none' })),
      'ord returned invalid outputs',
    ],
  ])('fails the sync when %s, and stores nothing', async (_name, breakServer, message) => {
    breakServer()

    await expect(syncActiveWallet()).rejects.toThrow(message)
    await expect(sendMax()).rejects.toThrow(message)
    expect(await storedSnapshot()).toBeNull()
    expect((await activeAccountState()).usedReceiveIndexes).toEqual([])
  })

  it('fails the sync when Esplora refuses to list an address’s coins', async () => {
    chain.refuseCoinList(await paymentAddress('receive', 0))

    await expect(syncActiveWallet()).rejects.toThrow(tooManyCoinsMessage)
  })

  it('fails the sync for a single-address wallet while ord is unreachable', async () => {
    await addPrivateKeyWallet({ name: '', privateKey: '01'.padStart(64, '0'), scriptType: 'p2tr' })
    chain.fund(
      (await walletAddresses(await requireActiveWallet(), networks.regtest)).ordinals(0).address,
      1n,
    )
    chain.setOrdDown(true)

    await expect(syncActiveWallet()).rejects.toThrow(ordUnreachableMessage)
  })

  it('syncs again once the server is back', async () => {
    chain.setOrdDown(true)
    await expect(syncActiveWallet()).rejects.toThrow(ordUnreachableMessage)
    chain.setOrdDown(false)

    expect((await syncActiveWallet()).snapshot.balances.available).toBe('10000')
  })

  it('fails the sync when the snapshot does not fit in session storage', async () => {
    await fakeBrowser.storage.session.set({ filler: 'x'.repeat(sessionQuotaBytes - 500) })
    enforceSessionQuota()

    await expect(syncActiveWallet()).rejects.toThrow(sessionFullMessage)
  })
})

describe('a mainnet server that stopped following the chain', () => {
  // The fake chain answers at mainnet's built-in servers, with its tip's median time in 2023, so
  // each test sets the clock against that tip.
  beforeEach(async () => {
    chain = await startWallet()
    asMainnetBuild()
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      chain.fetch(
        url
          .replace(`${defaultEndpoints.mainnet.esploraUrl}/`, esploraUrl)
          .replace(`${defaultEndpoints.mainnet.ordUrl}/`, ordUrl),
        init,
      ),
    )
  })

  function clockPastTip(seconds: number): void {
    vi.useFakeTimers({ toFake: ['Date'], now: (medianTimeAt(chain.tipHeight()) + seconds) * 1_000 })
  }

  it('fails the sync with what Saffron saw and both causes, and stores nothing', async () => {
    clockPastTip(86_400)

    await expect(syncActiveWallet()).rejects.toThrow(
      "The newest block Esplora returned from https://mempool.ord.net is 24 hours behind this computer's clock. Either the server has stopped following the chain, or this computer's clock is wrong.",
    )

    const record = await requireActiveWallet()

    expect(await readStorage('session', sessionKeys.snapshot(record.id, 'mainnet'))).toBeNull()
  })

  it('syncs against a tip an hour behind the clock', async () => {
    clockPastTip(3_600)

    expect((await syncActiveWallet()).tipHeight).toBe(chain.tipHeight())
  })

  it.each(['present', 'missing'])(
    'rejects a stale protected account read with its supporting payment %s',
    async (payment) => {
      clockPastTip(86_400)
      const record = await requireActiveWallet()
      const saved = await updateAccountState(record.id, 'mainnet', (account) => ({
        ...account,
        scanned: true,
        connectedSites: [origin],
        chosenOrdinalsIndex: gapLimit,
        addedOrdinalsIndexes: [gapLimit],
        usedOrdinalsIndexes: [gapLimit - 1],
        confirmedOrdinalsIndex: gapLimit - 1,
      }))
      if (payment === 'present') {
        // Serve the mainnet address's history from a funded address on the regtest fake.
        const mainnet = (await walletAddresses(record, networks.mainnet)).ordinals(gapLimit - 1)
        const regtest = await ordinalsAddress(gapLimit - 1)
        chain.fund(regtest, 10_000n)
        const fetch = globalThis.fetch
        vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
          fetch(url.replace(mainnet.address, regtest), init),
        )
      }

      await expect(call('getAccounts', {})).rejects.toMatchObject({ name: 'StaleTipError' })
      expect(accountStateFor(await loadWalletState(), record.id, 'mainnet')).toEqual(saved)
    },
  )
})

describe('pending spends', () => {
  beforeEach(() => {
    fakeBrowser.reset()
  })

  it('keeps each wallet’s pending spends apart', async () => {
    const first = { walletId: 'first', network: 'regtest' as const }
    const second = { walletId: 'second', network: 'regtest' as const }

    await recordPendingSpends(first, 'first', ['a:0'])
    await recordPendingSpends(second, 'second', ['b:0'])

    expect(await pendingOutpoints(first)).toEqual(new Set(['a:0']))
    expect(await pendingOutpoints(second)).toEqual(new Set(['b:0']))
  })

  it('forgets a pending spend after thirty minutes', async () => {
    const scope = { walletId: 'first', network: 'regtest' as const }

    vi.useFakeTimers({ toFake: ['Date'] })
    await recordPendingSpends(scope, 'first', ['a:0'])
    vi.setSystemTime(Date.now() + 29 * 60_000)

    expect(await pendingOutpoints(scope)).toEqual(new Set(['a:0']))

    vi.setSystemTime(Date.now() + 2 * 60_000)

    expect(await pendingOutpoints(scope)).toEqual(new Set())
  })
})

describe('a send someone else replaced', () => {
  let spent: string

  beforeEach(async () => {
    chain = await startWallet()
    vi.useFakeTimers({ toFake: ['Date'] })
    spent = chain.fund(await paymentAddress('receive', 0), 50_000n)
    chain.fund(await paymentAddress('receive', 1), 40_000n)
  })

  // Saffron's send reaches the mempool, and then another transaction takes its place, as a payer's
  // fee bump drops a child that paid for their payment.
  async function sendReplaced(): Promise<string> {
    const preview = await send('10000')
    const { txid } = await confirmSend(preview.planId)

    expect(preview.inputs.map((input) => input.outpoint)).toEqual([spent])
    chain.applyBroadcast(txid)
    chain.drop(txid)

    return txid
  }

  function outpoints(sync: SyncResult): string[] {
    return sync.utxos.map(outpointOf)
  }

  it('gives its coins back once it is two minutes old, to the balance and to sends', async () => {
    await sendReplaced()

    expect((await syncActiveWallet()).snapshot.balances.total).toBe('40000')

    vi.setSystemTime(Date.now() + replacedAfterMilliseconds + 1)

    expect((await syncActiveWallet()).snapshot.balances.total).toBe('90000')

    const preview = await sendMax()

    expect(preview.inputs.map((input) => input.outpoint)).toContain(spent)
    expect((await confirmSend(preview.planId)).txid).toMatch(/^[0-9a-f]{64}$/)
  })

  it('keeps its coins hidden for two minutes, as a server that hasn’t heard of it yet lists them', async () => {
    const txid = await sendReplaced()

    vi.setSystemTime(Date.now() + replacedAfterMilliseconds - 1_000)

    expect(outpoints(await syncActiveWallet())).not.toContain(spent)
    expect(chain.requests.filter((url) => url.endsWith(`tx/${txid}`))).toEqual([])
  })

  it('keeps a coin hidden while Esplora knows the send that spent it, though it still lists the coin', async () => {
    const address = await paymentAddress('receive', 0)
    const listed: unknown = await (await chain.fetch(`${esploraUrl}address/${address}/utxo`)).json()
    const preview = await send('10000')
    const { txid } = await confirmSend(preview.planId)

    chain.applyBroadcast(txid)
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url.endsWith(`address/${address}/utxo`)
        ? Promise.resolve(Response.json(listed))
        : chain.fetch(url, init),
    )
    vi.setSystemTime(Date.now() + replacedAfterMilliseconds + 1)

    expect(outpoints(await syncActiveWallet())).not.toContain(spent)
    expect(chain.requests.filter((url) => url.endsWith(`tx/${txid}`))).toHaveLength(1)
  })

  it('keeps a send recorded while Esplora is asked about the replaced one', async () => {
    const txid = await sendReplaced()
    const scope = { walletId: (await requireActiveWallet()).id, network: 'regtest' as const }

    vi.setSystemTime(Date.now() + replacedAfterMilliseconds + 1)

    const asked = chain.hold(`tx/${txid}`)
    const syncing = syncActiveWallet()

    await asked.held
    await recordPendingSpends(scope, 'f'.repeat(64), [spent])
    asked.release()

    expect(outpoints(await syncing)).not.toContain(spent)
    expect(await pendingOutpoints(scope)).toEqual(new Set([spent]))
  })
})

describe('reserved listing payouts', () => {
  beforeEach(async () => {
    chain = await startWallet()
  })

  it('discovers payments to reserved listing payout addresses through the bulk scan without individual stats reads', async () => {
    const wallet = await requireActiveWallet()
    const unpaidReserved = await Promise.all(
      [1, 2, 3, 5].map((index) => paymentAddress('receive', index)),
    )
    const paidReserved = await paymentAddress('receive', 4)

    await updateAccountState(wallet.id, 'regtest', (account) =>
      withReservedReceiveIndexes(account, [1, 2, 3, 4, 5]),
    )
    invalidateSync()
    chain.fund(paidReserved, 15_000n)

    const before = chain.requests.length
    const { snapshot } = await syncActiveWallet()
    const requests = chain.requests.slice(before)

    for (const address of unpaidReserved) {
      expect(requests).not.toContain(`${esploraUrl}address/${address}`)
    }
    expect(snapshot.utxos.some((utxo) => utxo.address === paidReserved)).toBe(true)
  })
})
