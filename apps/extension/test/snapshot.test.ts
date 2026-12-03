import type { EsploraTransaction, OrdClient } from '@saffron/chain'
import {
  confirmationsAt,
  type KeySpend,
  type ProtectionContext,
  type WalletUtxo,
} from '@saffron/core'
import { describe, expect, it } from 'vitest'
import {
  type BumpContext,
  buildActivity,
  computeBalances,
  snapshotInscriptions,
  snapshotUtxos,
} from '../src/background/services/snapshot'

const noLocks: ProtectionContext = { lockedOutpoints: new Set() }
const taprootSpend: KeySpend = { kind: 'key', scriptType: 'p2tr', publicKey: '02', path: null }

function utxo(overrides: Partial<WalletUtxo>): WalletUtxo {
  return {
    txid: 'a'.repeat(64),
    vout: 0,
    value: 10_000n,
    address: 'bcrt1qpayment',
    scriptPubKey: '0014',
    role: 'receive',
    spend: { kind: 'key', scriptType: 'p2wpkh', publicKey: '02', path: null },
    confirmations: 1,
    lockStartTime: null,
    inscriptions: [],
    inscriptionCount: overrides.inscriptions?.length ?? 0,
    indexed: true,
    ...overrides,
  }
}

describe('balances', () => {
  it('splits a lanes wallet into available, pending and protected', () => {
    const balances = computeBalances(
      [
        utxo({ vout: 0, value: 50_000n }),
        utxo({ vout: 1, value: 7_000n, confirmations: 0 }),
        utxo({ vout: 2, value: 3_000n, confirmations: 0, role: 'change' }),
        utxo({ vout: 3, value: 10_000n, role: 'ordinals', spend: taprootSpend }),
      ],
      noLocks,
    )

    expect(balances).toEqual({
      total: '70000',
      available: '50000',
      pending: '10000',
      protected: '10000',
    })
  })

  it('leaves dust out of available, since sends never select it', () => {
    const balances = computeBalances(
      [utxo({ vout: 0, value: 293n }), utxo({ vout: 1, value: 10_000n })],
      noLocks,
    )

    expect(balances).toEqual({
      total: '10293',
      available: '10000',
      pending: '0',
      protected: '0',
    })
  })

  it('leaves unconfirmed and unindexed dust out of pending, but protects dust postage', () => {
    const balances = computeBalances(
      [
        utxo({ vout: 0, value: 293n, confirmations: 0 }),
        utxo({ vout: 1, value: 293n, indexed: false }),
        utxo({ vout: 2, value: 329n, role: 'ordinals', spend: taprootSpend }),
      ],
      noLocks,
    )

    expect(balances).toEqual({
      total: '915',
      available: '0',
      pending: '0',
      protected: '329',
    })
  })

  it('counts a confirmed coin ord has not indexed yet as pending', () => {
    const balances = computeBalances([utxo({ value: 4_000n, indexed: false })], noLocks)

    expect(balances).toMatchObject({ available: '0', pending: '4000' })
  })

  it('protects user-locked payment coins', () => {
    const locked: ProtectionContext = { lockedOutpoints: new Set([`${'a'.repeat(64)}:0`]) }

    expect(computeBalances([utxo({ value: 5_000n })], locked).protected).toBe('5000')
  })

  it('protects inscribed coins in a single-address wallet and holds back unindexed ones', () => {
    const balances = computeBalances(
      [
        utxo({ vout: 0, role: 'single', value: 1_000n, inscriptions: ['i0'] }),
        utxo({ vout: 1, role: 'single', value: 2_000n, indexed: false }),
        utxo({ vout: 2, role: 'single', value: 4_000n }),
      ],
      noLocks,
    )

    expect(balances).toMatchObject({ available: '4000', pending: '2000', protected: '1000' })
  })
})

describe('snapshot coins', () => {
  it('marks unconfirmed and unindexed coins as pending', () => {
    const coins = snapshotUtxos(
      [utxo({ vout: 0 }), utxo({ vout: 1, confirmations: 0 }), utxo({ vout: 2, indexed: false })],
      noLocks,
      [],
      new Set(),
    )

    expect(coins.map((coin) => coin.pending)).toEqual([false, true, true])
  })
})

describe('snapshot inscriptions', () => {
  it('lists the newest first, cursed ones next, and ones not read yet last', () => {
    const ord = { contentUrl: (id: string) => id, previewUrl: (id: string) => id } as OrdClient
    const details = new Map([
      ['blessedi0', { number: 5, contentType: 'text/plain', parents: ['parenti0'] }],
      ['cursedi0', { number: -3, contentType: 'text/plain', parents: [] }],
    ])
    const inscriptions = snapshotInscriptions(
      [utxo({ inscriptions: ['unreadi0', 'cursedi0', 'blessedi0'] })],
      noLocks,
      details,
      ord,
      true,
    )

    expect(inscriptions.map(({ id }) => id)).toEqual(['blessedi0', 'cursedi0', 'unreadi0'])
    expect(inscriptions.map(({ parents }) => parents)).toEqual([['parenti0'], [], []])
  })
})

describe('confirmations', () => {
  it.each([
    [null, 0],
    [100, 1],
    [91, 10],
    [101, 0],
  ])('counts a block at height %s as %s confirmations at tip 100', (blockHeight, expected) => {
    expect(confirmationsAt(blockHeight, 100)).toBe(expected)
  })
})

describe('activity', () => {
  const wallet = new Set(['mine-1', 'mine-2'])
  const noBumps: BumpContext = { sent: [], childCoins: new Set(), feeCoins: new Set() }

  function transaction(overrides: Partial<EsploraTransaction>): EsploraTransaction {
    return {
      txid: 'b'.repeat(64),
      isCoinbase: false,
      blockHeight: 100,
      blockHash: '11'.repeat(32),
      blockTime: 1_700_000_000,
      virtualSize: 110,
      inputs: [],
      outputs: [],
      ...overrides,
    }
  }

  // Like Esplora's address page: mempool and the newest 25 confirmed transactions.
  function history(transactions: EsploraTransaction[]) {
    const confirmed = transactions.filter((entry) => entry.blockHeight !== null)
    const newest = [...confirmed]
      .sort((first, second) => (second.blockHeight ?? 0) - (first.blockHeight ?? 0))
      .slice(0, 25)

    return {
      stats: {
        confirmed: { ...emptyStats, transactionCount: confirmed.length },
        mempool: { ...emptyStats, transactionCount: transactions.length - confirmed.length },
      },
      transactions: [...transactions.filter((entry) => entry.blockHeight === null), ...newest],
    }
  }

  const emptyStats = {
    transactionCount: 0,
    fundedOutputCount: 0,
    fundedSum: 0,
    spentOutputCount: 0,
    spentSum: 0,
  }

  function payments(prefix: string, count: number, firstHeight: number) {
    return Array.from({ length: count }, (_, offset) =>
      transaction({
        txid: `${prefix}${offset}`,
        blockHeight: firstHeight + offset,
        outputs: [{ address: 'mine-1', value: 1_000n }],
      }),
    )
  }

  it('nets inputs and outputs that belong to the wallet', () => {
    const {
      activity: [entry],
    } = buildActivity(
      [
        history([
          transaction({
            inputs: [{ outpoint: `${'ee'.repeat(32)}:0`, address: 'mine-1', value: 100_000n }],
            outputs: [
              { address: 'someone', value: 60_000n },
              { address: 'mine-2', value: 39_800n },
            ],
          }),
        ]),
      ],
      wallet,
      101,
      noBumps,
    )

    expect(entry).toMatchObject({ netValue: '-60200', confirmations: 2 })
  })

  it("offers a bump on a pending send of Saffron's own, or on one paying the wallet", () => {
    const pending = { blockHeight: null, blockTime: null }
    const own = transaction({
      ...pending,
      txid: 'own',
      inputs: [{ outpoint: `${'ee'.repeat(32)}:1`, address: 'mine-1', value: 2_000n }],
      outputs: [
        { address: 'someone', value: 1_000n },
        { address: 'mine-2', value: 890n },
      ],
    })
    const combined = transaction({
      ...pending,
      txid: 'combined',
      outputs: [{ address: 'mine-2', value: 1_000n }],
    })
    const replaced = transaction({ ...pending, txid: 'replaced' })
    const incoming = transaction({
      ...pending,
      txid: 'incoming',
      outputs: [{ address: 'mine-1', value: 1_000n }],
    })
    const paidFor = transaction({
      ...pending,
      txid: 'paid-for',
      outputs: [{ address: 'mine-1', value: 1_000n }],
    })
    const outgoing = transaction({
      ...pending,
      txid: 'outgoing',
      outputs: [{ address: 'someone', value: 1_000n }],
    })
    const confirmed = transaction({
      txid: 'confirmed',
      blockHeight: 90,
      outputs: [{ address: 'mine-1', value: 1_000n }],
    })
    const bumps: BumpContext = {
      sent: [
        { txid: 'own', change: 1 },
        { txid: 'combined', change: 0 },
        { txid: 'replaced', change: 1, replaced: true },
      ],
      childCoins: new Set(['incoming:0', 'confirmed:0']),
      feeCoins: new Set(['plain:0']),
    }
    const { activity, more } = buildActivity(
      [history([own, combined, replaced, incoming, paidFor, outgoing, confirmed])],
      wallet,
      100,
      bumps,
    )

    const offers = activity.map(({ txid, bump }) => [
      txid,
      bump && { speedUp: bump.speedUp, cancellable: bump.cancellable },
    ])

    expect(offers).toEqual([
      ['own', { speedUp: 'speed-up', cancellable: true }],
      ['combined', { speedUp: 'speed-up', cancellable: false }],
      ['replaced', null],
      ['incoming', { speedUp: 'child', cancellable: false }],
      ['paid-for', null],
      ['outgoing', null],
      ['confirmed', null],
    ])
    expect(activity[0]?.bump?.feeRate).toBe(1)
    expect(more).toBe(false)

    const { activity: unpaid } = buildActivity([history([incoming])], wallet, 100, {
      ...bumps,
      feeCoins: new Set(),
    })

    expect(unpaid[0]?.bump).toBeNull()
  })

  it('lists each transaction once with pending ones first', () => {
    const confirmed = transaction({ txid: 'c'.repeat(64), blockHeight: 90 })
    const pending = transaction({ txid: 'd'.repeat(64), blockHeight: null, blockTime: null })
    const { activity, more } = buildActivity(
      [history([confirmed, pending]), history([confirmed])],
      wallet,
      100,
      noBumps,
    )

    expect(activity.map((entry) => entry.txid)).toEqual([pending.txid, confirmed.txid])
    expect(activity[0]?.confirmations).toBe(0)
    expect(more).toBe(false)
  })

  it('leaves no gaps when an address has more transactions than its page lists', () => {
    const busy = payments('busy-', 40, 300)
    const older = payments('older-', 10, 100)
    const pending = transaction({ txid: 'pending', blockHeight: null, blockTime: null })
    const { activity, more } = buildActivity(
      [history([...busy, pending]), ...older.map((entry) => history([entry]))],
      wallet,
      400,
      noBumps,
    )

    expect(activity.map((entry) => entry.txid)).toEqual([
      'pending',
      ...busy
        .slice(16)
        .map((entry) => entry.txid)
        .reverse(),
    ])
    expect(more).toBe(true)
  })

  it('stops above the oldest block a page reaches, since the page may cut that block', () => {
    const above = payments('above-', 24, 302)
    const listed = transaction({ txid: 'listed', blockHeight: 301 })
    const cut = transaction({ txid: 'cut', blockHeight: 301 })
    const page = history([...above, listed, cut])

    expect(page.stats.confirmed.transactionCount).toBe(26)
    expect(page.transactions.map((entry) => entry.txid)).toContain('listed')
    expect(page.transactions.map((entry) => entry.txid)).not.toContain('cut')

    const { activity, more } = buildActivity([page], wallet, 400, noBumps)

    expect(activity.map((entry) => entry.txid)).toEqual(above.map((entry) => entry.txid).reverse())
    expect(more).toBe(true)
  })

  it('ignores the page of an address that lists none of its confirmed transactions', () => {
    const mempoolOnly = {
      stats: {
        confirmed: { ...emptyStats, transactionCount: 3 },
        mempool: { ...emptyStats, transactionCount: 2 },
      },
      transactions: ['pending-0', 'pending-1'].map((txid) =>
        transaction({ txid, blockHeight: null, blockTime: null }),
      ),
    }
    const { activity, more } = buildActivity(
      [mempoolOnly, history(payments('paid-', 2, 100))],
      wallet,
      200,
      noBumps,
    )

    expect(activity.map((entry) => entry.txid)).toEqual([
      'pending-0',
      'pending-1',
      'paid-1',
      'paid-0',
    ])
    expect(more).toBe(true)
  })

  it('lists every transaction when each address page is complete', () => {
    const { activity, more } = buildActivity(
      [history(payments('first-', 25, 300)), history(payments('second-', 10, 100))],
      wallet,
      400,
      noBumps,
    )

    expect(activity).toHaveLength(35)
    expect(more).toBe(false)
  })

  it('lists the newest of more transactions than a page holds, and says there are more', () => {
    const reads = [
      history(payments('first-', 25, 300)),
      history(payments('second-', 25, 200)),
      history(payments('third-', 20, 100)),
    ]
    const first = buildActivity(reads, wallet, 400, noBumps)
    const second = buildActivity(reads, wallet, 400, noBumps, 100)

    expect(first.activity).toHaveLength(50)
    expect(first.more).toBe(true)
    expect(second.activity).toHaveLength(70)
    expect(second.activity.slice(0, 50)).toEqual(first.activity)
    expect(second.more).toBe(false)
  })

  it("reaches an address's first transaction once pages after its read ended", () => {
    const busy = payments('busy-', 40, 300)
    const older = payments('older-', 10, 100)
    const read = history(busy)
    const reads = [read, ...older.map((entry) => history([entry]))]

    expect(buildActivity(reads, wallet, 400, noBumps, 100).activity).toHaveLength(24)

    const whole = { ...read, transactions: [...busy].reverse(), ended: true }
    const { activity, more } = buildActivity(
      [whole, ...older.map((entry) => history([entry]))],
      wallet,
      400,
      noBumps,
      100,
    )

    expect(activity.map((entry) => entry.txid)).toEqual(
      [...older, ...busy].map((entry) => entry.txid).reverse(),
    )
    expect(more).toBe(false)
  })
})
