import {
  ChainError,
  type EsploraClient,
  type EsploraTransaction,
  historyLength,
  historyPageSize,
  requestConcurrency,
  statsConcurrency,
} from '@saffron/chain'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { historyCache, loadHistories, saveReads } from '../src/background/services/address-history'
import { LockedError, lock, unlock } from '../src/background/services/session'
import { esploraUnreachableMessage, syncActiveWallet } from '../src/background/services/sync'
import type { WalletAddress } from '../src/background/services/wallet-addresses'
import { requireActiveWallet } from '../src/background/services/wallets'
import { readStorage } from '../src/background/storage/extension-storage'
import { sessionKeys } from '../src/shared/storage-keys'
import { esploraUrl, type FakeChain, ordUrl } from './fake-chain'
import { activeAccountState, paymentAddress, startWallet, vaultPassword } from './service-setup'

let chain: FakeChain

beforeEach(async () => {
  chain = await startWallet()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const firstPage = '/txs?max_txs=5'

type RawCoin = { value: number }

function requestsFor(address: string, path: string): number {
  return chain.requests.filter((url) => url === `${esploraUrl}address/${address}${path}`).length
}

function fundInBlocks(address: string, blocks: number): void {
  for (let index = 0; index < blocks; index += 1) {
    chain.fund(address, 10_000n)
    chain.mine()
  }
}

describe('address history', () => {
  it('fetches coins and history again only for addresses whose stats changed', async () => {
    const first = await paymentAddress('receive', 0)
    const second = await paymentAddress('receive', 1)

    chain.fund(first, 10_000n)
    chain.fund(second, 20_000n)
    await syncActiveWallet()
    await syncActiveWallet()

    expect([requestsFor(first, '/utxo'), requestsFor(second, '/utxo')]).toEqual([1, 1])
    expect([requestsFor(first, firstPage), requestsFor(second, firstPage)]).toEqual([1, 1])

    chain.fund(first, 5_000n)

    const { snapshot } = await syncActiveWallet()

    expect([requestsFor(first, '/utxo'), requestsFor(second, '/utxo')]).toEqual([2, 1])
    expect(snapshot.balances.total).toBe('35000')
  })

  it('lists every transaction of an address with more than a page of them in Activity', async () => {
    const address = await paymentAddress('receive', 0)
    const funded = [
      ...Array.from({ length: 3 }, () => chain.fund(address, 10_000n)),
      ...Array.from({ length: historyPageSize }, () =>
        chain.fund(address, 10_000n, { confirmed: false }),
      ),
    ]

    const { snapshot } = await syncActiveWallet()

    expect(snapshot.activity.map((entry) => entry.txid).sort()).toEqual(
      funded.map((outpoint) => outpoint.split(':')[0]).sort(),
    )
  })

  it('asks for one page of a long history read before once a new payment confirms', async () => {
    const address = await paymentAddress('receive', 0)

    fundInBlocks(address, historyLength + 5)
    await syncActiveWallet()

    const start = chain.requests.length
    const payment = chain.fund(address, 20_000n, { confirmed: false }).split(':')[0]

    chain.mine()

    const { snapshot } = await syncActiveWallet()
    const historyRequests = chain.requests
      .slice(start)
      .filter((url) => url.startsWith(`${esploraUrl}address/${address}/txs`))

    expect(historyRequests).toEqual([`${esploraUrl}address/${address}${firstPage}`])
    expect(snapshot.activity[0]?.txid).toBe(payment)
  })

  it('keeps nothing a load read once Saffron locked while it ran', async () => {
    const walletAddress = { address: await paymentAddress('receive', 0) } as WalletAddress
    const counts = { fundedOutputCount: 0, fundedSum: 0, spentOutputCount: 0, spentSum: 0 }
    const handed: (readonly EsploraTransaction[] | undefined)[] = []
    let answer = () => {}
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    const esplora = {
      addressStats: async () => ({
        confirmed: { ...counts, transactionCount: 1 },
        mempool: { ...counts, transactionCount: 0 },
      }),
      addressUtxos: async () => [],
      addressTransactions: async (_address: string, lastRead?: readonly EsploraTransaction[]) => {
        handed.push(lastRead)
        await answered

        return [{} as EsploraTransaction]
      },
    } as unknown as EsploraClient
    const cache = await historyCache('scope')
    const underWay = loadHistories(cache, [walletAddress], esplora)

    await vi.waitFor(() => expect(handed).toHaveLength(1))
    await lock()
    answer()
    await underWay
    await saveReads(cache)
    await unlock(vaultPassword)
    await loadHistories(await historyCache('scope'), [walletAddress], esplora)

    // The address is read again, handed nothing, though its stats are as the first load read them.
    expect(handed).toEqual([undefined, undefined])
  })

  it(`reads stats ${statsConcurrency} at a time, and the coins and histories of ${requestConcurrency} addresses at a time`, async () => {
    const addresses = Array.from(
      { length: 40 },
      (_, index) => ({ address: `address ${index}` }) as WalletAddress,
    )
    const counts = { fundedOutputCount: 0, fundedSum: 0, spentOutputCount: 0, spentSum: 0 }
    const underWay = { stats: 0, coins: 0 }
    const most = { stats: 0, coins: 0 }
    const asked: (keyof typeof underWay)[] = []
    const answering = async (kind: keyof typeof underWay) => {
      asked.push(kind)
      underWay[kind] += 1
      most[kind] = Math.max(most[kind], underWay[kind])
      await new Promise((resolve) => setTimeout(resolve, 0))
      underWay[kind] -= 1
    }
    const esplora = {
      addressStats: async () => {
        await answering('stats')

        return {
          confirmed: { ...counts, transactionCount: 1 },
          mempool: { ...counts, transactionCount: 0 },
        }
      },
      addressUtxos: async () => {
        await answering('coins')

        return []
      },
      addressTransactions: async () => [{} as EsploraTransaction],
    } as unknown as EsploraClient

    await loadHistories(await historyCache('scope'), addresses, esplora)

    expect(most).toEqual({ stats: statsConcurrency, coins: requestConcurrency })
    // Coins start as soon as the first stale stats resolve, without waiting for every address's stats.
    expect(asked.indexOf('coins')).toBeGreaterThan(0)
    expect(asked.indexOf('coins')).toBeLessThan(addresses.length)
  })

  it('takes no cache once Saffron locked while it checked the session', async () => {
    const read = fakeBrowser.storage.local.get.bind(fakeBrowser.storage.local)
    let markHeld = () => {}
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      markHeld = resolve
    })
    const released = new Promise<void>((resolve) => {
      release = resolve
    })

    vi.spyOn(fakeBrowser.storage.local, 'get').mockImplementationOnce(async (keys) => {
      markHeld()
      await released

      return read(keys as never)
    })

    const taking = historyCache('scope')

    await held
    await lock()
    release()

    await expect(taking).rejects.toThrow(LockedError)
  })

  it('keeps nothing a sync read once Saffron locked while it scanned for used addresses', async () => {
    const address = await paymentAddress('receive', 0)

    chain.fund(address, 10_000n)

    const scan = chain.hold('addresses/txs?max_txs=5')
    const underWay = syncActiveWallet()

    await scan.held
    await lock()
    await unlock(vaultPassword)
    scan.release()
    await underWay

    // The sync that was scanning read the address, and so did the one that ran again after the lock.
    expect(requestsFor(address, firstPage)).toBe(2)
  })

  it('reads an address again whose last read lists fewer transactions than its stats count', async () => {
    const address = await paymentAddress('receive', 0)

    fundInBlocks(address, 12)
    await syncActiveWallet()
    chain.mine()

    const block = Array.from({ length: 6 }, () => chain.fund(address, 10_000n).split(':')[0])
    const secondPage = `${esploraUrl}address/${address}/txs/chain/${block[4]}?max_txs=5`
    let cutShort = 0

    // Like an electrs that is replacing the block: the chain's list ends after the first page.
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url !== secondPage || cutShort > 0) return chain.fetch(url, init)

      cutShort += 1

      return Response.json([])
    })

    const short = await syncActiveWallet()
    const whole = await syncActiveWallet()

    expect(cutShort).toBe(1)
    expect(short.snapshot.activity.length).toBeLessThan(18)
    expect(whole.snapshot.activity).toHaveLength(18)
  })

  // What arrives after an address's stats were read and is gone by the next sync leaves them as
  // they were.
  it.each(['/utxo', firstPage])(
    'reads an address again whose last read of %s holds something unconfirmed',
    async (path) => {
      const address = await paymentAddress('receive', 0)
      let arrived = 0

      chain.fund(address, 10_000n)
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        const response = await chain.fetch(url, init)

        if (url !== `${esploraUrl}address/${address}${path}` || arrived > 0) return response

        arrived += 1

        const [first, ...rest] = await response.json()

        return Response.json([
          { ...first, txid: 'c'.repeat(64), status: { confirmed: false } },
          first,
          ...rest,
        ])
      })
      await syncActiveWallet()

      const { snapshot } = await syncActiveWallet()

      expect(requestsFor(address, path)).toBe(2)
      expect(snapshot.balances).toMatchObject({ total: '10000', pending: '0' })
      expect(snapshot.activity).toHaveLength(1)
    },
  )

  // As from one of several servers behind a URL that hasn't indexed the newest block yet.
  it.each([
    [
      'lacks a coin its stats count',
      (coins: RawCoin[]) => coins.filter(({ value }) => value !== 20_000),
    ],
    [
      'lacks a coin worth nothing that its stats count',
      (coins: RawCoin[]) => coins.filter(({ value }) => value !== 0),
    ],
    [
      'holds a coin of another value than its stats count',
      (coins: RawCoin[]) =>
        coins.map((coin) => (coin.value === 20_000 ? { ...coin, value: 1 } : coin)),
    ],
  ])('reads an address again whose last read %s', async (_name, behind) => {
    const address = await paymentAddress('receive', 0)
    let answered = 0

    chain.fund(address, 10_000n)
    chain.mine()
    chain.fund(address, 20_000n)
    chain.fund(address, 0n)
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await chain.fetch(url, init)

      if (url !== `${esploraUrl}address/${address}/utxo` || answered > 0) return response

      answered += 1

      return Response.json(behind(await response.json()))
    })
    await syncActiveWallet()

    const { snapshot } = await syncActiveWallet()

    expect(requestsFor(address, '/utxo')).toBe(2)
    expect(snapshot.balances.total).toBe('30000')
  })

  it('reads the coins of an address with transactions whatever its output counts say', async () => {
    const address = await paymentAddress('receive', 0)

    chain.fund(address, 10_000n)
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await chain.fetch(url, init)

      if (url !== `${esploraUrl}address/${address}`) return response

      const stats = await response.json()

      for (const part of [stats.chain_stats, stats.mempool_stats]) part.funded_txo_count = 0

      return Response.json(stats)
    })

    const { snapshot } = await syncActiveWallet()

    expect(requestsFor(address, '/utxo')).toBe(1)
    expect(snapshot.balances.total).toBe('10000')
  })

  it('reads an address with mempool transactions again although its stats are unchanged', async () => {
    const address = await paymentAddress('receive', 0)
    const replaced = chain.fund(address, 50_000n, { confirmed: false }).split(':')[0] ?? ''
    const replacement = 'b'.repeat(64)

    await syncActiveWallet()

    // A fee bump keeps the payment's amount, so only the txid changes, and ord no
    // longer knows the replaced one.
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.startsWith(ordUrl) && String(init?.body).includes(replaced)) {
        return new Response('output not found', { status: 404 })
      }

      const response = await chain.fetch(url, init)

      if (!url.startsWith(`${esploraUrl}address/${address}/`)) return response

      return new Response((await response.text()).replaceAll(replaced, replacement))
    })

    const { utxos, snapshot } = await syncActiveWallet()

    expect(utxos.map((utxo) => utxo.txid)).toEqual([replacement])
    expect(snapshot.balances.pending).toBe('50000')
    expect(requestsFor(address, '/utxo')).toBe(2)
  })

  it('fails the sync when one address cannot be read, and records nothing from it', async () => {
    const failing = await paymentAddress('receive', 1)

    chain.fund(await paymentAddress('receive', 0), 10_000n)
    chain.fund(failing, 20_000n)
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url === `${esploraUrl}address/${failing}${firstPage}`
        ? Promise.reject(new TypeError('Failed to fetch'))
        : chain.fetch(url, init),
    )

    const record = await requireActiveWallet()

    const failure = syncActiveWallet()

    await expect(failure).rejects.toThrow(esploraUnreachableMessage)
    // Its words quote the server's, so its type keeps it from a site.
    await expect(failure).rejects.toBeInstanceOf(ChainError)
    expect((await activeAccountState()).usedReceiveIndexes).toEqual([])
    expect(await readStorage('session', sessionKeys.snapshot(record.id, 'regtest'))).toBeNull()
  })
})
