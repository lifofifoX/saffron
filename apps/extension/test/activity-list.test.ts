import { historyLength, historyPageSize } from '@saffron/chain'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  listActivity,
  repeatedHistoryMessage,
  shortHistoryMessage,
} from '../src/background/services/activity-list'
import { lock } from '../src/background/services/session'
import {
  esploraFailedMessage,
  invalidateSync,
  otherWalletMessage,
  syncActiveWallet,
} from '../src/background/services/sync'
import {
  addPrivateKeyWallet,
  requireActiveWallet,
  selectWallet,
} from '../src/background/services/wallets'
import type { FakeChain } from './fake-chain'
import { ordinalsAddress, paymentAddress, startWallet } from './service-setup'

let chain: FakeChain

const busyPayments = 70
const oldPayments = 3

// A wallet whose ordinals address was paid in each of 70 blocks, after three payments to payment
// addresses: a sync's read lists the ordinals address's newest 50.
async function startBusyWallet(): Promise<{ busy: string[]; old: string[] }> {
  chain = await startWallet()

  const protectedAddress = await ordinalsAddress()
  const old: string[] = []
  const busy: string[] = []

  for (let payment = 0; payment < oldPayments; payment += 1) {
    old.push(txidOf(chain.fund(await paymentAddress('receive', payment), 2_000n)))
    chain.mine()
  }

  for (let payment = 0; payment < busyPayments; payment += 1) {
    busy.push(txidOf(chain.fund(protectedAddress, 1_000n)))
    chain.mine()
  }

  return { busy: busy.reverse(), old: old.reverse() }
}

function txidOf(outpoint: string): string {
  return outpoint.split(':')[0] ?? ''
}

function chainPages(): string[] {
  return chain.requests.filter((url) => url.includes('/txs/chain'))
}

function txids(list: { activity: { txid: string }[] }): string[] {
  return list.activity.map(({ txid }) => txid)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("Activity's older pages", () => {
  let busy: string[]
  let old: string[]

  beforeEach(async () => {
    ;({ busy, old } = await startBusyWallet())
  })

  it("stops a sync's list above the block its fullest read reaches, and says there is more", async () => {
    const { snapshot } = await syncActiveWallet()

    expect(snapshot.activity.map(({ txid }) => txid)).toEqual(busy.slice(0, historyLength - 1))
    expect(snapshot.moreActivity).toBe(true)
  })

  it('reads only the pages a longer list takes, and keeps them for the next one', async () => {
    await syncActiveWallet()

    const before = chainPages().length
    const listed = await listActivity(55)

    // A page of five lists four more whole blocks and the block the sync's read stopped in.
    expect(txids(listed)).toEqual(busy.slice(0, 55))
    expect(listed.more).toBe(true)
    expect(chainPages()).toHaveLength(before + 2)

    expect(txids(await listActivity(59))).toEqual(busy.slice(0, 59))
    expect(chainPages()).toHaveLength(before + 2)

    // Another sync that reads the address no differently keeps its pages.
    invalidateSync()
    await syncActiveWallet()

    expect(txids(await listActivity(59))).toEqual(busy.slice(0, 59))
    expect(chainPages()).toHaveLength(before + 2)

    expect(txids(await listActivity(60))).toEqual(busy.slice(0, 60))
    expect(chainPages()).toHaveLength(before + 3)
  })

  it("goes back to the wallet's first transaction, every address's in order", async () => {
    await syncActiveWallet()

    const before = chainPages().length
    const listed = await listActivity(historyLength - 1 + 50)

    expect(txids(listed)).toEqual([...busy, ...old])
    expect(listed.more).toBe(false)
    // Four pages of five, which list as many as the address's stats count.
    expect(chainPages()).toHaveLength(before + (busyPayments - historyLength) / historyPageSize)
    expect(chainPages().every((url) => url.endsWith(`?max_txs=${historyPageSize}`))).toBe(true)

    expect(txids(await listActivity(500))).toEqual([...busy, ...old])
    expect(chainPages()).toHaveLength(before + (busyPayments - historyLength) / historyPageSize)
  })

  it('gives the first page as the sync listed it', async () => {
    const { snapshot } = await syncActiveWallet()
    const listed = await listActivity(snapshot.activity.length)

    expect(listed).toEqual({ activity: snapshot.activity, more: true })
    expect(chainPages().filter((url) => /\/txs\/chain\/[0-9a-f]{64}\?/.test(url))).toHaveLength(
      historyLength / historyPageSize - 1,
    )
  })

  it('starts the pages over after a read of the address that lists another payment', async () => {
    await syncActiveWallet()
    await listActivity(60)

    const before = chainPages().length
    const newest = txidOf(chain.fund(await ordinalsAddress(), 1_000n))

    chain.mine()
    invalidateSync()
    await syncActiveWallet()

    expect(txids(await listActivity(60))).toEqual([newest, ...busy].slice(0, 60))
    expect(chainPages().length).toBeGreaterThan(before)
  })

  it('keeps the pages through each sync that reads the address again while a payment waits', async () => {
    const waiting = txidOf(chain.fund(await ordinalsAddress(), 1_000n, { confirmed: false }))

    await syncActiveWallet()
    await listActivity(60)

    const before = chainPages().length
    const reads = chain.requests.length

    invalidateSync()
    await syncActiveWallet()

    // The sync read the address again, and its read ends at the transaction the last one ended at.
    expect(chain.requests.length).toBeGreaterThan(reads)
    expect(txids(await listActivity(60))).toEqual([waiting, ...busy].slice(0, 60))
    expect(chainPages()).toHaveLength(before)

    chain.mine()
    invalidateSync()
    await syncActiveWallet()

    expect(txids(await listActivity(60))).toEqual([waiting, ...busy].slice(0, 60))
    expect(chainPages()).toHaveLength(before)
  })

  it('starts the pages over when they left out a payment the earlier read listed as unconfirmed', async () => {
    const address = await ordinalsAddress()
    const waiting = txidOf(chain.fund(address, 1_000n, { confirmed: false }))
    let listedWaiting: object | undefined
    let paging = false

    // The first page after the sync's read lists the waiting payment in a block, as electrs does
    // for a moment after a block took it.
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await chain.fetch(url, init)

      if (url.endsWith(`/address/${address}/txs?max_txs=${historyPageSize}`)) {
        const page = await response.json()

        listedWaiting ??= page[0]

        return Response.json(page)
      }

      if (!paging || !url.includes('/txs/chain/')) return response

      const page = await response.json()

      paging = false

      return Response.json([{ ...listedWaiting, status: page[0].status }, ...page.slice(0, -1)])
    })

    await syncActiveWallet()
    paging = true

    expect(txids(await listActivity(60))).toEqual([waiting, ...busy].slice(0, 60))

    chain.drop(waiting)

    const arrived = txidOf(chain.fund(address, 1_000n, { confirmed: false }))

    invalidateSync()
    await syncActiveWallet()

    const before = chainPages().length

    expect(txids(await listActivity(60))).toEqual([arrived, ...busy].slice(0, 60))
    expect(chainPages().length).toBeGreaterThan(before)
  })

  it('reads two lists asked for at once one after the other, each page once', async () => {
    await syncActiveWallet()

    const before = chainPages().length
    const [first, second] = await Promise.all([listActivity(60), listActivity(60)])

    expect(txids(first)).toEqual(busy.slice(0, 60))
    expect(second).toEqual(first)
    expect(chainPages()).toHaveLength(before + 3)
  })

  it('refuses a server that lists a transaction again, and reads anew the next time', async () => {
    await syncActiveWallet()

    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      chain.fetch(url.replace(/\/txs\/chain\/[0-9a-f]{64}/, '/txs/chain'), init),
    )

    await expect(listActivity(60)).rejects.toThrow(repeatedHistoryMessage)

    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', chain.fetch)

    expect(txids(await listActivity(60))).toEqual(busy.slice(0, 60))
  })

  it('refuses a page that lists a transaction twice in place of another, though the count then holds', async () => {
    await syncActiveWallet()

    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await chain.fetch(url, init)

      if (!url.includes('/txs/chain/')) return response

      const [first, , ...rest] = await response.json()

      return Response.json([first, first, ...rest])
    })

    await expect(listActivity(historyLength + 50)).rejects.toThrow(repeatedHistoryMessage)
  })

  it('refuses a later page that lists again a payment the read lists as unconfirmed', async () => {
    chain = await startWallet()

    const receive = await paymentAddress('receive', 0)
    let newest: unknown

    chain.fund(receive, 1_000n)
    chain.mine()

    for (let payment = 0; payment < historyLength; payment += 1) {
      chain.fund(receive, 1_000n, { confirmed: false })
    }

    await syncActiveWallet()
    chain.mine()

    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const response = await chain.fetch(url, init)

      if (!url.includes('/txs/chain')) return response

      const [first, ...rest] = await response.json()

      newest ??= first

      return Response.json(url.includes('/txs/chain/') ? [newest, ...rest] : [first, ...rest])
    })

    await expect(listActivity(historyLength + 50)).rejects.toThrow(repeatedHistoryMessage)
  })

  it('refuses a history that ends short of what the address counts, and reads anew the next time', async () => {
    await syncActiveWallet()

    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url.includes('/txs/chain/') ? Promise.resolve(Response.json([])) : chain.fetch(url, init),
    )

    await expect(listActivity(60)).rejects.toThrow(shortHistoryMessage)

    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', chain.fetch)

    expect(txids(await listActivity(60))).toEqual(busy.slice(0, 60))
  })

  it('refuses a history that ends short though payments that wait fill the count', async () => {
    chain = await startWallet()

    const receive = await paymentAddress('receive', 0)
    const waiting = historyLength - 5

    for (let payment = 0; payment < 10; payment += 1) {
      chain.fund(receive, 1_000n)
      chain.mine()
    }

    for (let payment = 0; payment < waiting; payment += 1) {
      chain.fund(receive, 1_000n, { confirmed: false })
    }

    await syncActiveWallet()

    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url.includes('/txs/chain/') ? Promise.resolve(Response.json([])) : chain.fetch(url, init),
    )

    await expect(listActivity(historyLength + 50)).rejects.toThrow(shortHistoryMessage)

    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', chain.fetch)

    const listed = await listActivity(historyLength + 50)

    expect(listed.activity).toHaveLength(waiting + 10)
    expect(listed.more).toBe(false)
  })

  // Electrs indexes a block before it updates its mempool, so for a moment it counts and lists
  // the block's transactions as confirmed and as unconfirmed.
  it('takes a history whole when its count holds a payment the read lists as unconfirmed', async () => {
    chain = await startWallet()

    const receive = await paymentAddress('receive', 0)
    const statsUrl = `/address/${receive}`
    const chainUrl = `/address/${receive}/txs/chain?max_txs=${historyPageSize}`
    let taken: unknown

    for (let payment = 0; payment < 3; payment += 1) {
      chain.fund(receive, 1_000n)
      chain.mine()
    }

    for (let payment = 0; payment < historyLength + 5; payment += 1) {
      chain.fund(receive, 1_000n, { confirmed: false })
    }

    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const answer = await (await chain.fetch(url, init)).json()

      if (url.endsWith(`${statsUrl}/txs?max_txs=${historyPageSize}`)) taken ??= answer[0]

      if (url.endsWith(statsUrl)) {
        answer.chain_stats = { ...answer.chain_stats, tx_count: answer.chain_stats.tx_count + 1 }
      }

      if (url.endsWith(chainUrl)) {
        return Response.json([{ ...(taken as object), status: answer[0].status }, ...answer])
      }

      return Response.json(answer)
    })

    const { snapshot } = await syncActiveWallet()
    const listed = await listActivity(historyLength + 50)

    expect(listed.activity.slice(0, historyLength)).toEqual(snapshot.activity)
    expect(listed.activity).toHaveLength(historyLength + 3)
    expect(listed.more).toBe(false)
  })

  it('says so when the server fails, and reads the page again the next time', async () => {
    await syncActiveWallet()

    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url.includes('/txs/chain/')
        ? Promise.resolve(new Response('database is locked', { status: 500 }))
        : chain.fetch(url, init),
    )

    await expect(listActivity(60)).rejects.toThrow(esploraFailedMessage)

    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', chain.fetch)

    const before = chainPages().length

    expect(txids(await listActivity(60))).toEqual(busy.slice(0, 60))
    expect(chainPages()).toHaveLength(before + 3)
  })

  it('lists the wallet that asked, and refuses once another is active at its turn', async () => {
    const asking = (await requireActiveWallet()).id
    const other = await addPrivateKeyWallet({
      name: '',
      privateKey: '1'.padStart(64, '0'),
      scriptType: 'p2wpkh',
    })

    await selectWallet(asking)
    await syncActiveWallet()

    const page = chain.hold(`?max_txs=${historyPageSize}`)
    const reading = listActivity(60)
    const waiting = listActivity(60)
    const refused = expect(waiting).rejects.toThrow(otherWalletMessage)

    await page.held
    await selectWallet(other.id)
    page.release()

    expect(txids(await reading)).toEqual(busy.slice(0, 60))
    await refused
  })

  it("reads from the chain's newest for an address whose read lists only unconfirmed payments", async () => {
    chain = await startWallet()

    const receive = await paymentAddress('receive', 0)
    const confirmed = [1, 2, 3].map(() => {
      const txid = txidOf(chain.fund(receive, 1_000n))

      chain.mine()

      return txid
    })

    for (let payment = 0; payment < historyLength; payment += 1) {
      chain.fund(receive, 1_000n, { confirmed: false })
    }

    const { snapshot } = await syncActiveWallet()

    expect(snapshot.activity.every(({ confirmations }) => confirmations === 0)).toBe(true)
    expect(snapshot.moreActivity).toBe(true)

    const listed = await listActivity(historyLength + 50)

    expect(txids(listed).slice(historyLength)).toEqual(confirmed.reverse())
    expect(listed.more).toBe(false)
    expect(chainPages().at(-1)).toMatch(/\/txs\/chain\?max_txs=5$/)
  })

  it('leaves a payment its read lists as unconfirmed so, though a page lists it in a block', async () => {
    chain = await startWallet()

    const receive = await paymentAddress('receive', 0)
    const first = txidOf(chain.fund(receive, 1_000n))

    chain.mine()

    for (let payment = 0; payment < historyLength; payment += 1) {
      chain.fund(receive, 1_000n, { confirmed: false })
    }

    const { snapshot } = await syncActiveWallet()

    chain.mine()

    const listed = await listActivity(historyLength + 50)

    expect(listed.activity.slice(0, historyLength)).toEqual(snapshot.activity)
    expect(txids(listed).slice(historyLength)).toEqual([first])
    expect(listed.more).toBe(false)
  })

  it('takes a whole number above zero for the count', async () => {
    await expect(listActivity(0)).rejects.toThrow('count must be a whole number')
    await expect(listActivity(1.5)).rejects.toThrow('count must be a whole number')
  })

  it('answers nothing once Saffron locks, before a read or while it waits for a page', async () => {
    await syncActiveWallet()

    const page = chain.hold(`?max_txs=${historyPageSize}`)
    const reading = listActivity(60)
    const refused = expect(reading).rejects.toThrow('Saffron is locked')

    await page.held
    await lock()
    page.release()
    await refused

    await expect(listActivity(60)).rejects.toThrow('Saffron is locked')
  })
})
