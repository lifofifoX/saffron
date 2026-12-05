import { describe, expect, it } from 'vitest'
import {
  absoluteLockOf,
  absoluteLockRemaining,
  absoluteTimeThreshold,
  inputFee,
  isDust,
  isPending,
  isPlainCoin,
  isProtected,
  isSpendable,
  isStrayBitcoin,
  isUnlocked,
  mayCarryAssets,
  openingNoticeSeconds,
  outpointOf,
  type ProtectionContext,
  protectionReasons,
  relativeLockOf,
  relativeLockRemaining,
  relativeTimeFlag,
  relativeTimeUnit,
  roughSeconds,
  type ScriptPath,
  type ScriptSpend,
  type SpendContext,
  spendProblem,
  type WalletUtxo,
  withinOpeningNotice,
} from '../src'
import { inscriptionId, keySpend, keys, walletUtxo } from './wallet-fixtures'

const noLocks: ProtectionContext = { lockedOutpoints: new Set() }
const atTip: SpendContext = { ...noLocks, tipHeight: 200, tipMedianTime: 1_700_100_000 }
const keyPath: ScriptPath = {
  sequence: 0xfffffffd,
  lockTime: 0,
  older: null,
  after: null,
  inputWeight: 230,
}
const scriptSpend: ScriptSpend = {
  kind: 'script',
  outputType: 'p2tr',
  walletId: 'vault',
  chain: 'receive',
  index: 1,
  path: keyPath,
}

describe('protection in miniscript wallets', () => {
  it('protects the ordinals address, and inscriptions at any address', () => {
    const ordinals = walletUtxo(1, keys.ordinals, 10_000n, { spend: { ...scriptSpend, index: 0 } })
    const inscribed = walletUtxo(2, keys.receive, 10_000n, {
      spend: scriptSpend,
      inscriptions: [inscriptionId(9)],
    })
    const plain = walletUtxo(4, keys.receive, 10_000n, { spend: scriptSpend })

    expect(protectionReasons(ordinals, noLocks)).toEqual(['ordinals-address'])
    expect(protectionReasons(inscribed, noLocks)).toEqual(['inscription'])
    expect(protectionReasons(plain, noLocks)).toEqual([])
  })
})

describe('protection in lane-based wallets', () => {
  it('protects every ordinals-address UTXO, even plain SATS', () => {
    const plain = walletUtxo(1, keys.ordinals, 10_000n)

    expect(protectionReasons(plain, noLocks)).toEqual(['ordinals-address'])
    expect(isProtected(plain, noLocks)).toBe(true)
  })

  it('leaves payment UTXOs spendable even when ord reports an inscription', () => {
    const inscribed = walletUtxo(2, keys.receive, 10_000n, {
      inscriptions: [inscriptionId(9)],
      indexed: false,
    })

    expect(protectionReasons(inscribed, noLocks)).toEqual([])
    expect(isProtected(walletUtxo(3, keys.change, 10_000n), noLocks)).toBe(false)
  })

  it('protects user-locked payment UTXOs', () => {
    const utxo = walletUtxo(4, keys.receive, 10_000n)
    const context = { lockedOutpoints: new Set([outpointOf(utxo)]) }

    expect(protectionReasons(utxo, context)).toEqual(['user-locked'])
    expect(isProtected(walletUtxo(4, keys.receive, 10_000n, { vout: 1 }), context)).toBe(false)
  })

  it('lists both reasons for a locked ordinals UTXO', () => {
    const utxo = walletUtxo(5, keys.ordinals, 10_000n)
    const context = { lockedOutpoints: new Set([outpointOf(utxo)]) }

    expect(protectionReasons(utxo, context)).toEqual(['ordinals-address', 'user-locked'])
  })
})

describe('protection in single-address wallets', () => {
  it('leaves indexed cardinal UTXOs spendable', () => {
    expect(isProtected(walletUtxo(1, keys.nested, 10_000n), noLocks)).toBe(false)
  })

  it('protects UTXOs carrying inscriptions', () => {
    const utxo = walletUtxo(2, keys.nested, 10_000n, { inscriptions: [inscriptionId(1)] })

    expect(protectionReasons(utxo, noLocks)).toEqual(['inscription'])
  })

  it('combines indexer reasons with user locks', () => {
    const utxo = walletUtxo(3, keys.nested, 10_000n, { inscriptions: [inscriptionId(3)] })
    const context = { lockedOutpoints: new Set([outpointOf(utxo)]) }

    expect(protectionReasons(utxo, context)).toEqual(['inscription', 'user-locked'])
  })
})

describe('isProtected', () => {
  it('holds exactly when a reason does, for every role, spend, cargo and lock', () => {
    const roles = ['ordinals', 'receive', 'change', 'single'] as const
    const spends = [keySpend(keys.receive), scriptSpend]

    for (const role of roles) {
      for (const spend of spends) {
        for (const inscriptions of [[], [inscriptionId(9)]]) {
          const utxo = walletUtxo(1, keys.receive, 10_000n, { role, spend, inscriptions })

          for (const context of [noLocks, { lockedOutpoints: new Set([outpointOf(utxo)]) }]) {
            expect(isProtected(utxo, context)).toBe(protectionReasons(utxo, context).length > 0)
          }
        }
      }
    }
  })
})

describe('isSpendable', () => {
  it('admits a confirmed unprotected UTXO', () => {
    expect(isSpendable(walletUtxo(1, keys.receive, 10_000n), atTip, 5)).toBe(true)
  })

  it('rejects protected UTXOs', () => {
    expect(isSpendable(walletUtxo(1, keys.ordinals, 10_000n), atTip, 1)).toBe(false)
  })

  it('requires value at the dust limit or above', () => {
    expect(isSpendable(walletUtxo(1, keys.receive, 293n), atTip, 1)).toBe(false)
    expect(isSpendable(walletUtxo(1, keys.receive, 294n), atTip, 1)).toBe(true)
  })

  it.each([
    ['p2wpkh', keys.receive, 294n],
    ['p2tr', keys.ordinals, 330n],
    ['p2sh', keys.nested, 540n],
    ['p2pkh', keys.legacy, 546n],
  ] as const)('holds %s coins to their own dust limit', (_, key, limit) => {
    expect(isDust(walletUtxo(1, key, limit - 1n))).toBe(true)
    expect(isDust(walletUtxo(1, key, limit))).toBe(false)
  })

  it('holds a miniscript coin to the dust limit of its output type', () => {
    const witnessScript: ScriptSpend = { ...scriptSpend, outputType: 'p2wsh' }

    expect(isDust(walletUtxo(1, keys.receive, 329n, { spend: witnessScript }))).toBe(true)
    expect(isDust(walletUtxo(1, keys.receive, 330n, { spend: witnessScript }))).toBe(false)
  })

  it('requires value above the fee to spend the input', () => {
    const fee = inputFee(keySpend(keys.receive), 20)

    expect(fee).toBe(1_360n)
    expect(isSpendable(walletUtxo(1, keys.receive, fee), atTip, 20)).toBe(false)
    expect(isSpendable(walletUtxo(1, keys.receive, fee + 1n), atTip, 20)).toBe(true)
  })

  it('rejects unconfirmed UTXOs, even change', () => {
    const unconfirmed = { confirmations: 0 }

    expect(isSpendable(walletUtxo(1, keys.receive, 10_000n, unconfirmed), atTip, 1)).toBe(false)
    expect(isSpendable(walletUtxo(1, keys.change, 10_000n, unconfirmed), atTip, 1)).toBe(false)
  })

  it('rejects UTXOs ord has not indexed yet', () => {
    const unindexed = { indexed: false }

    expect(isSpendable(walletUtxo(1, keys.receive, 10_000n, unindexed), atTip, 1)).toBe(false)
    expect(isSpendable(walletUtxo(1, keys.nested, 10_000n, unindexed), atTip, 1)).toBe(false)
  })

  it('admits a protected coin the user picked and confirmed, and only that one', () => {
    const picked = walletUtxo(1, keys.ordinals, 10_000n)
    const other = walletUtxo(2, keys.ordinals, 10_000n)
    const locked = walletUtxo(3, keys.receive, 10_000n)
    const context: SpendContext = {
      ...atTip,
      lockedOutpoints: new Set([outpointOf(locked)]),
      confirmedOutpoints: new Set([outpointOf(picked), outpointOf(locked)]),
    }

    expect(spendProblem(picked, context, 1)).toBeNull()
    expect(spendProblem(locked, context, 1)).toBeNull()
    expect(spendProblem(other, context, 1)).toBe('protected')
  })

  it('admits a pending coin the user picked and confirmed, and only that one', () => {
    const unconfirmed = walletUtxo(1, keys.receive, 10_000n, { confirmations: 0 })
    const unindexed = walletUtxo(2, keys.ordinals, 10_000n, { indexed: false })
    const other = walletUtxo(3, keys.change, 10_000n, { confirmations: 0 })
    const context: SpendContext = {
      ...atTip,
      confirmedOutpoints: new Set([outpointOf(unindexed)]),
      confirmedPendingOutpoints: new Set([outpointOf(unconfirmed), outpointOf(unindexed)]),
    }

    expect(spendProblem(unconfirmed, context, 1)).toBeNull()
    expect(spendProblem(unindexed, context, 1)).toBeNull()
    expect(spendProblem(other, context, 1)).toBe('pending')
  })

  it('takes neither confirmation for the other', () => {
    const arriving = walletUtxo(1, keys.ordinals, 10_000n, { confirmations: 0 })
    const outpoints = new Set([outpointOf(arriving)])

    expect(spendProblem(arriving, { ...atTip, confirmedPendingOutpoints: outpoints }, 1)).toBe(
      'protected',
    )
    expect(spendProblem(arriving, { ...atTip, confirmedOutpoints: outpoints }, 1)).toBe('pending')
  })

  it('admits a dust or below-fee coin picked by hand, while still checking locks and confirmations', () => {
    const dust = walletUtxo(1, keys.receive, 200n)
    const belowFee = walletUtxo(2, keys.receive, 600n)
    const protectedDust = walletUtxo(3, keys.ordinals, 200n)
    const pendingDust = walletUtxo(4, keys.receive, 200n, { confirmations: 0 })
    const waiting: WalletUtxo = {
      ...walletUtxo(5, keys.receive, 10_000n, { confirmations: 0 }),
      spend: { ...scriptSpend, path: { ...keyPath, older: 6 } },
    }
    const picked = (utxo: WalletUtxo, extra: Partial<SpendContext> = {}): SpendContext => ({
      ...atTip,
      pickedOutpoints: new Set([outpointOf(utxo)]),
      ...extra,
    })

    expect(spendProblem(dust, picked(dust), 1)).toBeNull()
    expect(spendProblem(dust, picked(dust), 20)).toBeNull()
    expect(spendProblem(belowFee, picked(belowFee), 20)).toBeNull()
    expect(spendProblem(protectedDust, picked(protectedDust), 1)).toBe('protected')
    expect(
      spendProblem(
        protectedDust,
        picked(protectedDust, { confirmedOutpoints: new Set([outpointOf(protectedDust)]) }),
        1,
      ),
    ).toBeNull()
    expect(spendProblem(pendingDust, picked(pendingDust), 1)).toBe('pending')
    expect(
      spendProblem(
        pendingDust,
        picked(pendingDust, { confirmedPendingOutpoints: new Set([outpointOf(pendingDust)]) }),
        1,
      ),
    ).toBeNull()
    expect(
      spendProblem(
        waiting,
        picked(waiting, { confirmedPendingOutpoints: new Set([outpointOf(waiting)]) }),
        1,
      ),
    ).toBe('timelocked')
  })

  it('still holds a confirmed pick without pickedOutpoints to every other rule', () => {
    const confirm = (utxo: WalletUtxo): SpendContext => ({
      ...atTip,
      confirmedOutpoints: new Set([outpointOf(utxo)]),
      confirmedPendingOutpoints: new Set([outpointOf(utxo)]),
    })
    const dust = walletUtxo(1, keys.ordinals, 329n)
    const belowFee = walletUtxo(2, keys.receive, 600n, { confirmations: 0 })
    const waiting: WalletUtxo = {
      ...walletUtxo(3, keys.receive, 10_000n, { confirmations: 0 }),
      spend: { ...scriptSpend, path: { ...keyPath, older: 6 } },
    }

    expect(spendProblem(dust, confirm(dust), 1)).toBe('dust')
    expect(spendProblem(belowFee, confirm(belowFee), 20)).toBe('below-fee')
    expect(spendProblem(waiting, confirm(waiting), 1)).toBe('timelocked')
  })
})

describe('timelocked spend paths', () => {
  const after = (confirmations: number, path: Partial<ScriptPath>) =>
    walletUtxo(1, keys.receive, 10_000n, {
      confirmations,
      spend: { ...scriptSpend, path: { ...keyPath, ...path } },
    })

  it('waits until the coin has as many confirmations as the relative lock', () => {
    expect(isUnlocked(after(9, { older: 10, sequence: 10 }), atTip)).toBe(false)
    expect(isSpendable(after(9, { older: 10, sequence: 10 }), atTip, 1)).toBe(false)
    expect(isSpendable(after(10, { older: 10, sequence: 10 }), atTip, 1)).toBe(true)
  })

  it('waits until the tip reaches the absolute lock', () => {
    expect(isSpendable(after(1, { after: 201, lockTime: 201 }), atTip, 1)).toBe(false)
    expect(isSpendable(after(1, { after: 200, lockTime: 200 }), atTip, 1)).toBe(true)
  })

  // The fixture's coin counts from 1,700,000,000, and the tip's median time is 100,000 s later.
  it('waits until median time past has moved on by a time-based relative lock', () => {
    const units = (seconds: number) => relativeTimeFlag | (seconds / relativeTimeUnit)
    const unread = walletUtxo(1, keys.receive, 10_000n, {
      lockStartTime: null,
      spend: { ...scriptSpend, path: { ...keyPath, older: units(512), sequence: units(512) } },
    })

    expect(isSpendable(after(1, { older: units(99_840), sequence: units(99_840) }), atTip, 1)).toBe(
      true,
    )
    expect(
      isSpendable(after(1, { older: units(100_352), sequence: units(100_352) }), atTip, 1),
    ).toBe(false)
    expect(isSpendable(unread, atTip, 1)).toBe(false)
  })

  it('opens a time-based relative lock once exactly its time has passed', () => {
    const older = relativeTimeFlag | 195
    const startingAt = (lockStartTime: number) =>
      walletUtxo(1, keys.receive, 10_000n, {
        lockStartTime,
        spend: { ...scriptSpend, path: { ...keyPath, older, sequence: older } },
      })
    const exactly = atTip.tipMedianTime - 195 * relativeTimeUnit

    expect(isUnlocked(startingAt(exactly), atTip)).toBe(true)
    expect(isUnlocked(startingAt(exactly + 1), atTip)).toBe(false)
  })

  it('waits until median time past is past an absolute date', () => {
    expect(isSpendable(after(1, { after: 1_700_099_999, lockTime: 1_700_099_999 }), atTip, 1)).toBe(
      true,
    )
    expect(isSpendable(after(1, { after: 1_700_100_000, lockTime: 1_700_100_000 }), atTip, 1)).toBe(
      false,
    )
  })

  it('decodes locks the way consensus reads them', () => {
    expect(relativeLockOf(144)).toEqual({ kind: 'blocks', blocks: 144 })
    expect(relativeLockOf(relativeTimeFlag | 170)).toEqual({ kind: 'time', seconds: 87_040 })
    expect(absoluteLockOf(absoluteTimeThreshold - 1)).toEqual({
      kind: 'height',
      height: absoluteTimeThreshold - 1,
    })
    expect(absoluteLockOf(absoluteTimeThreshold)).toEqual({
      kind: 'time',
      time: absoluteTimeThreshold,
    })
  })

  it('counts what is left of a relative lock, from the coin confirming', () => {
    const coin = (confirmations: number, lockStartTime: number | null) => ({
      confirmations,
      lockStartTime,
    })
    const tenUnits = relativeTimeFlag | 10

    expect(relativeLockRemaining(coin(4, null), 10, atTip)).toEqual({ kind: 'blocks', blocks: 6 })
    expect(relativeLockRemaining(coin(12, null), 10, atTip)).toEqual({ kind: 'blocks', blocks: 0 })
    expect(relativeLockRemaining(coin(0, null), 10, atTip)).toBeNull()
    expect(relativeLockRemaining(coin(1, atTip.tipMedianTime - 1_000), tenUnits, atTip)).toEqual({
      kind: 'time',
      seconds: 4_120,
    })
    expect(relativeLockRemaining(coin(1, null), tenUnits, atTip)).toBeNull()
  })

  it('counts what is left of a lock time, reached once the next block can hold it', () => {
    expect(absoluteLockRemaining(250, atTip)).toEqual({ kind: 'blocks', blocks: 50 })
    expect(absoluteLockRemaining(150, atTip)).toEqual({ kind: 'blocks', blocks: 0 })
    expect(absoluteLockRemaining(atTip.tipMedianTime + 100, atTip)).toEqual({
      kind: 'time',
      seconds: 101,
    })
    expect(absoluteLockRemaining(atTip.tipMedianTime - 1, atTip)).toEqual({
      kind: 'time',
      seconds: 0,
    })
  })

  it('warns 30 days ahead, in blocks or time', () => {
    const blocksYear = { kind: 'blocks', blocks: 52_560 } as const
    const timeYear = { kind: 'time', seconds: 365 * 86_400 } as const

    expect(withinOpeningNotice({ kind: 'blocks', blocks: 4_320 }, blocksYear)).toBe(true)
    expect(withinOpeningNotice({ kind: 'blocks', blocks: 4_321 }, blocksYear)).toBe(false)
    expect(withinOpeningNotice({ kind: 'time', seconds: openingNoticeSeconds }, timeYear)).toBe(
      true,
    )
    expect(withinOpeningNotice({ kind: 'time', seconds: openingNoticeSeconds + 1 }, timeYear)).toBe(
      false,
    )
    expect(roughSeconds({ kind: 'blocks', blocks: 4_320 })).toBe(openingNoticeSeconds)
  })

  it('warns a tenth of a shorter lock ahead', () => {
    const week = { kind: 'blocks', blocks: 1_008 } as const

    expect(withinOpeningNotice({ kind: 'blocks', blocks: 100 }, week)).toBe(true)
    expect(withinOpeningNotice({ kind: 'blocks', blocks: 101 }, week)).toBe(false)
  })

  it('needs a path picked before it can judge a script coin', () => {
    const unpicked = walletUtxo(1, keys.receive, 10_000n, { spend: { ...scriptSpend, path: null } })

    expect(() => isSpendable(unpicked, atTip, 1)).toThrow('no spend path')
  })
})

describe('isStrayBitcoin', () => {
  it('finds plain bitcoin on the ordinals address, and nothing else', () => {
    expect(isStrayBitcoin(walletUtxo(1, keys.ordinals, 10_000n))).toBe(true)
    expect(isStrayBitcoin(walletUtxo(2, keys.receive, 10_000n))).toBe(false)
    expect(
      isStrayBitcoin(walletUtxo(3, keys.ordinals, 10_000n, { inscriptions: [inscriptionId(9)] })),
    ).toBe(false)
    expect(isStrayBitcoin(walletUtxo(5, keys.ordinals, 10_000n, { indexed: false }))).toBe(false)
    expect(isStrayBitcoin(walletUtxo(6, keys.ordinals, 10_000n, { confirmations: 0 }))).toBe(false)
  })

  it('counts inscriptions past the ones a coin keeps', () => {
    const bomb = walletUtxo(1, keys.ordinals, 10_000n, { inscriptions: [], inscriptionCount: 5 })

    expect(isStrayBitcoin(bomb)).toBe(false)
  })
})

describe('isPending', () => {
  it('holds back unconfirmed coins and coins ord has not indexed', () => {
    expect(isPending(walletUtxo(1, keys.receive, 10_000n))).toBe(false)
    expect(isPending(walletUtxo(1, keys.receive, 10_000n, { confirmations: 0 }))).toBe(true)
    expect(isPending(walletUtxo(1, keys.receive, 10_000n, { indexed: false }))).toBe(true)
  })
})

describe('plain coins', () => {
  it('are confirmed bitcoin no rule protects and ord reports nothing on', () => {
    const plain = walletUtxo(1, keys.receive, 10_000n)
    const locked = walletUtxo(2, keys.receive, 10_000n)
    const kept: [WalletUtxo, boolean][] = [
      [walletUtxo(3, keys.ordinals, 10_000n), true],
      [walletUtxo(4, keys.receive, 10_000n, { inscriptions: [inscriptionId(4)] }), true],
      [walletUtxo(6, keys.receive, 10_000n, { confirmations: 0, indexed: false }), true],
      [walletUtxo(7, keys.receive, 10_000n, { confirmations: 0 }), true],
      [locked, true],
    ]
    const context = { lockedOutpoints: new Set([outpointOf(locked)]) }

    expect(isPlainCoin(plain, context)).toBe(true)
    expect(mayCarryAssets(plain, context)).toBe(false)

    for (const [coin, mayCarry] of kept) {
      expect(isPlainCoin(coin, context)).toBe(false)
      expect(mayCarryAssets(coin, context)).toBe(mayCarry)
    }
  })
})
