import type { ChainTip } from '@saffron/core'
import type { SpendPath, WalletAnalysis } from '@saffron/miniscript'
import { describeBlocksFromNow } from '@saffron/ui'
import { describe, expect, it } from 'vitest'
import type { SetupEvent } from '../src/events/wallet-events'
import { chainProblem, openedLockWarning } from '../src/setup/chain-checks'
import { tipOf } from '../src/ui/wallet/wallet-scope'

const setup: SetupEvent = {
  kind: 'setup',
  name: 'Inheritance',
  network: 'regtest',
  context: 'tr',
  text: 'or(9@pk(Owner),1@and(pk(Heir),after(1000)))',
  keyNames: null,
  createdAtHeight: 500,
}

function analysisWaitingFor(after: number | null, older: number | null = null): WalletAnalysis {
  const path = { older, after } as SpendPath

  return { paths: [{ ...path, older: null, after: null }, path] } as WalletAnalysis
}

function tipAt(tipHeight: number, tipMedianTime = 1_700_000_000): ChainTip {
  return { tipHeight, tipMedianTime }
}

describe('chain checks', () => {
  it("holds the wallet's creation height to the member's own tip", () => {
    expect(chainProblem(setup, tipAt(500))).toBeNull()
    expect(chainProblem(setup, tipAt(499))).toBe(
      'The setup says it was made at block 500, but the chain is at block 499',
    )
  })

  it("warns about a path whose block has passed on the member's own tip", () => {
    expect(openedLockWarning(analysisWaitingFor(1_000), tipAt(999))).toBeNull()
    expect(openedLockWarning(analysisWaitingFor(null), tipAt(5_000))).toBeNull()
    expect(openedLockWarning(analysisWaitingFor(1_000), tipAt(1_000))).toBe(
      'Block 1,000 has passed, so a path that waits for it can spend now. If nobody has sent coins here yet, check that this is meant.',
    )
  })

  // A page stays open while blocks arrive, and Check again reads the chain again.
  it("holds a path's block to the page's latest read of the chain, and to the build's until one lands", () => {
    const wallet = { tip: tipAt(999) }
    const unread = { chain: { spending: null, tip: null } }
    const read = { chain: { spending: { read: tipAt(1_000) }, tip: tipAt(1_000) } }

    expect(tipOf(unread, wallet)).toEqual(tipAt(999))
    expect(tipOf(read, wallet)).toEqual(tipAt(1_000))
    expect(openedLockWarning(analysisWaitingFor(1_000), tipOf(unread, wallet))).toBeNull()
    expect(openedLockWarning(analysisWaitingFor(1_000), tipOf(read, wallet))).toContain(
      'Block 1,000 has passed',
    )
  })

  // A read that fails leaves the page nothing of the wallet's coins, and the block it read before
  // has passed all the same.
  it('keeps the tip of the last read that worked after one that fails', () => {
    const failed = { chain: { spending: null, tip: tipAt(1_000) } }

    expect(tipOf(failed, { tip: tipAt(999) })).toEqual(tipAt(1_000))
  })

  // The block has passed, but each coin on such a path still waits out its own timelock.
  it('says a path that also waits per coin spends each coin once that wait is over', () => {
    expect(openedLockWarning(analysisWaitingFor(1_000, 144), tipAt(1_000))).toBe(
      "Block 1,000 has passed, so a path that waits for it can spend each coin once that coin's own wait is over. If nobody has sent coins here yet, check that this is meant.",
    )

    const both = analysisWaitingFor(1_000, 144)
    const open = { older: null, after: 900 } as SpendPath

    expect(openedLockWarning({ ...both, paths: [...both.paths, open] }, tipAt(1_000))).toBe(
      'Block 900 has passed, so a path that waits for it can spend now. If nobody has sent coins here yet, check that this is meant.',
    )
  })

  it('warns about a path whose date is behind the median time past of the tip', () => {
    const date = 1_803_902_400

    expect(openedLockWarning(analysisWaitingFor(date), tipAt(999, date))).toBeNull()
    expect(openedLockWarning(analysisWaitingFor(date), tipAt(999, date + 1))).toBe(
      '1 March 2027, 12:00 UTC has passed, so a path that waits for it can spend now. If nobody has sent coins here yet, check that this is meant.',
    )
  })

  it('words a wait in blocks as a rough time from now', () => {
    expect(describeBlocksFromNow(1)).toBe('about 10 minutes from now')
    expect(describeBlocksFromNow(36)).toBe('about 6 hours from now')
    expect(describeBlocksFromNow(4_320)).toBe('about 30 days from now')
    expect(describeBlocksFromNow(52_560)).toBe('about 365 days from now')
    expect(describeBlocksFromNow(210_000)).toBe('about 4 years from now')
  })
})
