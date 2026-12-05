import {
  compileWallet,
  shownKeyNames,
  type WalletAnalysis,
  type WalletBackup,
} from '@saffron/miniscript'
import { parseHTML } from 'linkedom'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { keptWallet } from '../src/account/wallet-list'
import { compilePolicy, EngineUnavailableError } from '../src/engine/engine-client'
import type { SetupEvent, WalletEvent } from '../src/events/wallet-events'
import { buildWallet, compileOnce, type SetupCompile } from '../src/setup/wallet-setup'
import { summarizeWallet } from '../src/spend/wallet-summary'
import { useBuiltWallet, type WalletBuild } from '../src/ui/use-built-wallet'
import { type KeptCheck, useKeptCheck } from '../src/ui/wallet/use-kept-check'
import { loadEngine } from './engine'
import { memberAuthor, posted, statementWallet } from './posted-events'
import { accountKey, network } from './wallet-fixtures'

// An Esplora with nothing at the wallet's addresses. Its tip is no mock function: one of those
// handles a promise it returns, and a read left unhandled has to show as that.
const chain = vi.hoisted(() => ({
  tipReads: 0,
  readTip: async (): Promise<unknown> => null,
}))

vi.mock('@saffron/chain', async (original) => ({
  ...(await original<typeof import('@saffron/chain')>()),
  createEsploraClient: () => ({
    tip: () => {
      chain.tipReads += 1

      return chain.readTip()
    },
    usedAddresses: async () => new Set<string>(),
    addressUtxos: async () => [],
    addressTransactions: async () => [],
    feeEstimates: async () => ({}),
  }),
  createOrdClient: () => ({}),
}))
vi.mock('../src/engine/engine-client', async () => {
  const engine = await import('./engine-client-in-process')

  return { ...engine, compilePolicy: vi.fn(engine.compilePolicy) }
})
vi.mock('../src/account/wallet-list', async (original) => ({
  ...(await original<typeof import('../src/account/wallet-list')>()),
  keptWallet: vi.fn(),
}))
vi.mock('../src/events/create-wallet', () => ({ createWallet: vi.fn() }))
vi.mock('../src/account/account-api', () => ({}))

const { window, document } = parseHTML(
  '<!doctype html><html><body><div id="root"></div></body></html>',
)

Object.assign(globalThis, { window, document })

const tip = { id: '33'.repeat(32), height: 110, previousBlockHash: null, medianTime: 0 }
const keys = [accountKey(0), accountKey(1), accountKey(2)]
const setup: SetupEvent = {
  kind: 'setup',
  name: 'Treasury',
  network,
  context: 'tr',
  text: 'thresh(2,pk(Alice),pk(Bob),pk(Carol))',
  keyNames: null,
  createdAtHeight: 1,
}
const stopped = new EngineUnavailableError('The miniscript engine stopped. Try again.')

let analysis: WalletAnalysis
let kept: WalletBackup

function compiledWith(slotKeys: string[]): SetupCompile {
  const compiled = compileOnce(setup, slotKeys)

  if (!compiled) throw new Error('A slot has no key')

  return compiled
}

function root(): Element {
  const container = document.querySelector('#root')

  if (!container) throw new Error('The test document has no root')

  return container
}

beforeAll(() => {
  loadEngine()
  analysis = compileWallet({ text: 'thresh(2,pk(@0),pk(@1),pk(@2))', keys, context: 'tr', network })
  kept = {
    name: 'Treasury',
    network,
    descriptor: analysis.descriptor,
    keyNames: shownKeyNames(analysis, []),
    createdAtHeight: 1,
  }
})

beforeEach(() => {
  vi.mocked(compilePolicy).mockClear()
  vi.mocked(keptWallet).mockReturnValue(null)
  chain.tipReads = 0
  chain.readTip = async () => tip
})

describe('building a wallet', () => {
  it('reads the tip while the engine compiles', async () => {
    let finish = (_analysis: WalletAnalysis) => {}
    const compiling = new Promise<WalletAnalysis>((resolve) => {
      finish = resolve
    })
    const building = buildWallet(setup, () => compiling)

    await vi.waitFor(() => expect(chain.tipReads).toBe(1))
    finish(analysis)

    expect(await building).toMatchObject({ analysis, tip: { tipHeight: 110 } })
  })

  it("says what the engine refused, not that the tip couldn't be read, when both fail", async () => {
    chain.readTip = () => Promise.reject(new Error('Esplora is down'))

    await expect(
      buildWallet(setup, () => Promise.reject(new Error('Not a policy'))),
    ).rejects.toThrow('Not a policy')
    await expect(buildWallet(setup, compiledWith(keys))).rejects.toThrow('Esplora is down')
  })

  it('compiles a set of keys once, however many ask, and not until one does', async () => {
    const compiled = compiledWith(keys)

    expect(compilePolicy).not.toHaveBeenCalled()
    expect(await Promise.all([compiled(), compiled()])).toEqual([analysis, analysis])
    expect(compilePolicy).toHaveBeenCalledTimes(1)
    expect(compileOnce(setup, [keys[0] ?? '', null, keys[2] ?? ''])).toBeNull()
  })
})

// The check against the list's copy and the build each compiled the wallet, one after the other
// in the engine's worker.
describe('a wallet the list keeps a copy of', () => {
  it('is compiled once for its row on the start page', async () => {
    const events: WalletEvent[] = [
      setup,
      ...keys.map((key, slot) => ({ kind: 'key' as const, slot, key, source: 'pasted' as const })),
    ]
    const summary = await summarizeWallet(posted(events), statementWallet, memberAuthor, kept)

    expect(summary).toMatchObject({ kind: 'read', waitingOnYou: 0, ready: 0 })
    expect(compilePolicy).toHaveBeenCalledTimes(1)
  })

  describe('on its page', () => {
    let shown: { build: WalletBuild; kept: KeptCheck; buildAgain: () => void }

    // The two as the wallet's page wires them.
    function Wallet({ slotKeys }: { slotKeys: string[] }) {
      const { build, retry, compiled } = useBuiltWallet(setup, slotKeys, [])
      const built = build.kind === 'built' ? build.wallet.record : null

      shown = {
        build,
        kept: useKeptCheck('secret', setup, slotKeys, built, compiled, retry),
        buildAgain: retry,
      }

      return null
    }

    async function showWallet(): Promise<void> {
      await act(() => {
        render(h(Wallet, { slotKeys: keys }), root())
      })
    }

    beforeEach(() => {
      vi.mocked(keptWallet).mockReturnValue(kept)
    })

    afterEach(async () => {
      await act(() => {
        render(null, root())
      })
    })

    it('is compiled once for the check and the build', async () => {
      await showWallet()
      await vi.waitFor(() => expect(shown.build.kind).toBe('built'))

      expect(shown.kept.kind).toBe('kept')
      expect(compilePolicy).toHaveBeenCalledTimes(1)
    })

    it('is another wallet when the keys compile to another descriptor', async () => {
      vi.mocked(keptWallet).mockReturnValue({ ...kept, descriptor: 'tr(…)#abcdefgh' })
      await showWallet()
      await vi.waitFor(() => expect(shown.kept.kind).toBe('another'))

      expect(compilePolicy).toHaveBeenCalledTimes(1)
    })

    it('is compiled again by Try again after the engine failed, for both', async () => {
      vi.mocked(compilePolicy).mockRejectedValueOnce(stopped)
      await showWallet()
      await vi.waitFor(() => expect(shown.kept.kind).toBe('failed'))

      expect(shown.build).toEqual({ kind: 'failed', message: stopped.message })
      expect(compilePolicy).toHaveBeenCalledTimes(1)

      await act(() => {
        if (shown.kept.kind === 'failed') shown.kept.retry()
      })
      await vi.waitFor(() => expect(shown.build.kind).toBe('built'))

      expect(shown.kept.kind).toBe('kept')
      expect(compilePolicy).toHaveBeenCalledTimes(2)
    })

    // The check holds the compile the build was made from, so a build made again is checked again.
    it("is checked again when the build's own Try again compiles it again", async () => {
      vi.mocked(compilePolicy).mockRejectedValueOnce(stopped)
      await showWallet()
      await vi.waitFor(() => expect(shown.kept.kind).toBe('failed'))

      await act(() => {
        shown.buildAgain()
      })
      await vi.waitFor(() => expect(shown.build.kind).toBe('built'))

      expect(shown.kept.kind).toBe('kept')
      expect(compilePolicy).toHaveBeenCalledTimes(2)
    })
  })
})
