import { afterEach, describe, expect, it } from 'vitest'
import type { EsploraTransaction } from '../src'
import {
  address,
  asked,
  esploraOf,
  expectPagedHistories,
  fakeElectrs,
  type RawTransaction,
  rawTransaction,
  txidOf,
} from './fake-electrs'

type Server = {
  mempool: number[] // in the order they arrived
  chain: { id: number; height: number }[] // the newest block first, each in its own order
  height: number
  nextId: number
  // What electrs still has to do about a block: it indexes the block and updates its mempool in
  // two steps, so for a moment the block's transactions are in both, or in neither.
  settle: (() => void) | null
}

type Random = (bound: number) => number

const runs = 300
const readsWhileChanging = 4

afterEach(expectPagedHistories)

// xorshift32, so a failing run can be replayed from its seed.
function randomOf(seed: number): Random {
  let state = Math.imul(seed, 0x9e3779b9) || 1

  return (bound) => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5

    return (state >>> 0) % bound
  }
}

function serverOf(random: Random): Server {
  const server: Server = { mempool: [], chain: [], height: 100, nextId: 1, settle: null }
  const blocks = random(15)

  for (let block = 0; block < blocks; block += 1) {
    server.height += 1

    const size = 1 + random(8)

    for (let index = 0; index < size; index += 1) {
      server.chain.unshift({ id: newId(server), height: server.height })
    }
  }

  server.mempool = Array.from({ length: random(9) }, () => newId(server))

  return server
}

function newId(server: Server): number {
  server.nextId += 1

  return server.nextId
}

// A payment arrives, a mempool transaction is replaced and its replacement arrives last, a block
// confirms some of the mempool, in an order of its own, sometimes with a transaction the mempool
// never held, or electrs finishes with the last block.
function change(server: Server, random: Random): void {
  const kind = random(4)

  if (kind === 0) {
    server.mempool.push(newId(server))
    return
  }
  if (kind === 1) {
    const waiting = server.mempool.filter((id) => !isConfirmed(server, id))

    if (waiting.length === 0) return

    server.mempool.splice(server.mempool.indexOf(waiting[random(waiting.length)] as number), 1)
    server.mempool.push(newId(server))
    return
  }
  if (kind === 2 && server.settle === null) {
    mine(server, random)
    return
  }

  settle(server)
}

function mine(server: Server, random: Random): void {
  const confirmed = shuffled(
    server.mempool.filter(() => random(2) === 0),
    random,
  )

  if (random(3) === 0) confirmed.splice(random(confirmed.length + 1), 0, newId(server))

  server.height += 1

  const height = server.height
  const index = () => server.chain.unshift(...confirmed.map((id) => ({ id, height })))
  const forget = () => {
    server.mempool = server.mempool.filter((id) => !confirmed.includes(id))
  }
  const [first, second] = random(2) === 0 ? [index, forget] : [forget, index]

  first()
  server.settle = second
}

function settle(server: Server): void {
  server.settle?.()
  server.settle = null
}

function isConfirmed(server: Server, id: number): boolean {
  return server.chain.some((entry) => entry.id === id)
}

function shuffled(ids: number[], random: Random): number[] {
  const left = [...ids]
  const result: number[] = []

  while (left.length > 0) result.push(...left.splice(random(left.length), 1))

  return result
}

function serve(server: Server, history: RawTransaction[]): void {
  history.splice(
    0,
    history.length,
    ...server.mempool.map((id) => rawTransaction(id, null)),
    ...server.chain.map(({ id, height }) => rawTransaction(id, height)),
  )
}

// The mempool's transactions that no block holds, then the chain's: what a read should list.
function listOf(server: Server): string[] {
  return [
    ...server.mempool.filter((id) => !isConfirmed(server, id)).map((id) => `${txidOf(id)} waiting`),
    ...server.chain.map(({ id, height }) => `${txidOf(id)} at ${height}`),
  ].slice(0, 50)
}

function listed(transactions: EsploraTransaction[]): string[] {
  return transactions.map(
    ({ txid, blockHeight }) => `${txid} ${blockHeight === null ? 'waiting' : `at ${blockHeight}`}`,
  )
}

// Reads the address while the server changes, each read handed the last one that succeeded. Then
// the server stands still, first as it is, which can be between a block's two steps, then settled.
async function runOf(seed: number) {
  const random = randomOf(seed)
  const server = serverOf(random)
  const history: RawTransaction[] = []
  let changing = true
  const esplora = esploraOf(
    fakeElectrs(history, () => {
      if (!changing || random(3) !== 0) return

      change(server, random)
      serve(server, history)
    }),
  )
  let lastRead: EsploraTransaction[] = []

  serve(server, history)

  for (let read = 0; read < readsWhileChanging; read += 1) {
    try {
      lastRead = await esplora.addressTransactions(address, lastRead)
    } catch (error) {
      if (!String(error).includes('after_txid not found')) throw error
    }
  }

  changing = false

  const inBoth = server.mempool.some((id) => isConfirmed(server, id))
  const asItStands = { read: await esplora.addressTransactions(address), expected: listOf(server) }

  settle(server)
  serve(server, history)

  const start = asked.length
  const reread = await esplora.addressTransactions(address, lastRead)
  const middle = asked.length
  const fresh = await esplora.addressTransactions(address)
  const joined = middle - start < asked.length - middle

  return { inBoth, asItStands, reread, fresh, expected: listOf(server), joined }
}

describe('a read of a changing history', () => {
  it(`lists what the server lists once it stands still, handed the last read or not, in ${runs} seeded runs`, async () => {
    let joined = 0
    let inBoth = 0

    for (let seed = 1; seed <= runs; seed += 1) {
      const run = await runOf(seed).catch((error: unknown) => {
        throw new Error(`seed ${seed}: ${String(error)}`)
      })

      expect(listed(run.asItStands.read), `seed ${seed}, as it stands`).toEqual(
        run.asItStands.expected,
      )
      expect(listed(run.fresh), `seed ${seed}, settled`).toEqual(run.expected)
      expect(run.reread, `seed ${seed}, handed the last read`).toEqual(run.fresh)

      if (run.joined) joined += 1
      if (run.inBoth) inBoth += 1
    }

    // The runs take from the last read, and stop between a block's two steps, often enough to
    // test both.
    expect(joined).toBeGreaterThan(runs / 4)
    expect(inBoth).toBeGreaterThan(runs / 20)
  })
})
