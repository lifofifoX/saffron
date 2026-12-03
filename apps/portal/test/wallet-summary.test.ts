import { compileWallet, shownKeyNames } from '@saffron/miniscript'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { WalletEvent } from '../src/events/wallet-events'
import { restoredCopy } from '../src/setup/restore'
import type { ProposalStatus, ProposalView } from '../src/spend/proposal-views'
import { summarizeWallet, waitsOn } from '../src/spend/wallet-summary'
import { loadEngine } from './engine'
import { memberAuthor, posted, statementWallet } from './posted-events'
import { accountKey } from './wallet-fixtures'

vi.mock('../src/engine/engine-client', () => import('./engine-client-in-process'))
vi.mock('../src/events/create-wallet', () => ({ createWallet: vi.fn() }))
vi.mock('../src/account/account-api', () => ({}))

beforeAll(loadEngine)

// A proposal along a path where any 2 of keys 0, 1 and 2 sign, with these keys signed.
function view(signed: number[], status: ProposalStatus = { kind: 'collecting' }): ProposalView {
  return {
    status,
    open: {
      path: { signers: [{ threshold: 2, keys: [0, 1, 2] }] },
      collected: { signatures: signed.map((key) => ({ input: 0, key, signature: '' })) },
    },
  } as unknown as ProposalView
}

describe('what waits on a member', () => {
  it("is a proposal still collecting that one of the member's unsigned keys can complete", () => {
    expect(waitsOn(view([]), [1])).toBe(true)
    expect(waitsOn(view([0]), [1])).toBe(true)
    expect(waitsOn(view([1]), [1])).toBe(false)
    expect(waitsOn(view([0, 2]), [1])).toBe(false)
    expect(waitsOn(view([]), [])).toBe(false)
    expect(waitsOn(view([], { kind: 'ready' }), [1])).toBe(false)
    expect(waitsOn(view([], { kind: 'cancelled' }), [1])).toBe(false)
  })

  it('reads a wallet still waiting for keys without building it, and one with no events', async () => {
    const setup: WalletEvent = {
      kind: 'setup',
      name: 'Treasury',
      network: 'regtest',
      context: 'tr',
      text: 'thresh(2,pk(Alice),pk(Bob),pk(Carol))',
      keyNames: null,
      createdAtHeight: 1,
    }
    const key: WalletEvent = { kind: 'key', slot: 0, key: accountKey(0), source: 'pasted' }

    expect(
      await summarizeWallet(posted([setup, key]), statementWallet, memberAuthor, null),
    ).toEqual({
      kind: 'keys',
      filled: 1,
      slots: 3,
    })
    expect(await summarizeWallet([], statementWallet, memberAuthor, null)).toEqual({
      kind: 'empty',
    })
  })

  // On a relay that lost a wallet's events, whoever holds the link can set up another under it.
  // The row reads none of it: not its coins, its proposals, nor how many keys it has.
  it('reads nothing of another wallet under a link whose wallet the list keeps', async () => {
    const setup: WalletEvent = {
      kind: 'setup',
      name: 'Treasury',
      network: 'regtest',
      context: 'tr',
      text: 'thresh(2,pk(Alice),pk(Bob),pk(Carol))',
      keyNames: null,
      createdAtHeight: 1,
    }
    const keys: WalletEvent[] = [0, 1, 7].map((account, slot) => ({
      kind: 'key',
      slot,
      key: accountKey(account),
      source: 'pasted',
    }))
    const kept = {
      name: 'Treasury',
      network: 'regtest' as const,
      descriptor: 'tr(…)#abcdefgh',
      keyNames: ['', '', ''],
      createdAtHeight: 1,
    }
    const summarize = (events: WalletEvent[]) =>
      summarizeWallet(posted(events), statementWallet, memberAuthor, kept)

    expect(await summarize([setup, ...keys])).toEqual({ kind: 'replaced' })
    expect(await summarize([setup, ...keys.slice(0, 1)])).toEqual({ kind: 'replaced' })
    expect(await summarize(keys.slice(0, 1))).toEqual({ kind: 'replaced' })
    // Events the portal can't read take the link too, and nothing at all leaves it gone.
    expect(await summarizeWallet([], statementWallet, memberAuthor, kept, 1)).toEqual({
      kind: 'replaced',
    })
    expect(await summarizeWallet([], statementWallet, memberAuthor, kept)).toEqual({
      kind: 'empty',
    })
    expect(await summarizeWallet([], statementWallet, memberAuthor, null, 1)).toEqual({
      kind: 'empty',
    })
  })

  it('reads a wallet being set up again from the copy as one still waiting for keys', async () => {
    const analysis = compileWallet({
      text: 'thresh(2,pk(@0),pk(@1),pk(@2))',
      keys: [accountKey(0), accountKey(1), accountKey(2)],
      context: 'tr',
      network: 'regtest',
    })
    const kept = {
      name: 'Treasury',
      network: 'regtest' as const,
      descriptor: analysis.descriptor,
      keyNames: shownKeyNames(analysis, []),
      createdAtHeight: 1,
    }
    const again = await restoredCopy(kept)
    const events: WalletEvent[] = [again.setup, ...again.keys.slice(0, 2)]

    expect(await summarizeWallet(posted(events), statementWallet, memberAuthor, kept)).toEqual({
      kind: 'keys',
      filled: 2,
      slots: 3,
    })
  })
})
