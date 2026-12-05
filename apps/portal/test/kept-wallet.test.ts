import { backupFile, compileWallet, shownKeyNames, type WalletBackup } from '@saffron/miniscript'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { compilePolicy, EngineUnavailableError } from '../src/engine/engine-client'
import type { SetupEvent } from '../src/events/wallet-events'
import { isKeptWallet, isTakenWithoutSetup } from '../src/setup/kept-wallet'
import { openWithKey } from '../src/setup/open-backup'
import { restoredWallet } from '../src/setup/restore'
import { compileOnce } from '../src/setup/wallet-setup'
import { loadEngine } from './engine'
import { accountKey, network } from './wallet-fixtures'

vi.mock('../src/engine/engine-client', async () => {
  const engine = await import('./engine-client-in-process')

  return { ...engine, compilePolicy: vi.fn(engine.compilePolicy) }
})
vi.mock('../src/events/create-wallet', () => ({ createWallet: vi.fn() }))
vi.mock('../src/account/account-api', () => ({}))

let kept: WalletBackup

beforeAll(async () => {
  await loadEngine()
  kept = copyOf('thresh(2,pk(@0),pk(@1),pk(@2))')
})

const keys = [accountKey(0), accountKey(1), accountKey(2)]
const policy = 'thresh(2,pk(Alice),pk(Bob),pk(Carol))'

// The wallet as the members first set it up, from a policy that names its keys.
const setup: SetupEvent = {
  kind: 'setup',
  name: 'Vault',
  network,
  context: 'tr',
  text: policy,
  keyNames: null,
  createdAtHeight: 120,
}

function copyOf(text: string, walletKeys = keys): WalletBackup {
  const analysis = compileWallet({ text, keys: walletKeys, context: 'tr', network })
  const { contents } = backupFile({
    name: 'Vault',
    network,
    analysis,
    keyNames: shownKeyNames(analysis, []),
    createdAtHeight: 120,
  })

  return openWithKey(contents, walletKeys[1] ?? '').backup
}

// The check as the pages ask it, with the compile they go on to build the wallet from.
function isKept(
  copy: WalletBackup,
  link: SetupEvent,
  slotKeys: readonly (string | null)[],
): Promise<boolean> {
  return isKeptWallet(copy, link, slotKeys, compileOnce(link, slotKeys))
}

// On a relay that lost a wallet's events, whoever holds the link can set up another wallet under
// it. The list's copy is what tells the member's own from it, before anything of it shows.
describe("a link's wallet against the copy the list keeps", () => {
  it('is the copy’s wallet when it builds the copy’s descriptor, however it was set up', async () => {
    const again = await restoredWallet(kept)

    expect(await isKept(kept, setup, keys)).toBe(true)
    expect(
      await isKept(
        kept,
        again.setup,
        again.keys.map(({ key }) => key),
      ),
    ).toBe(true)
  })

  it('is another wallet with a key swapped, other terms, another network, or no build at all', async () => {
    const swapped = [keys[0], keys[1], accountKey(7)] as string[]
    const oneOfThree = { ...setup, text: 'thresh(1,pk(Alice),pk(Bob),pk(Carol))' }
    const unbuildable = { ...setup, text: 'thresh(2,pk(Alice),pk(Bob),older(Carol))' }

    expect(await isKept(kept, setup, swapped)).toBe(false)
    expect(await isKept(kept, oneOfThree, keys)).toBe(false)
    expect(await isKept(kept, unbuildable, keys)).toBe(false)
    expect(await isKept({ ...kept, network: 'mainnet' }, setup, keys)).toBe(false)
  })

  // Set it up again posts the copy's setup, then its keys one at a time, and may stop halfway.
  it('is the copy’s wallet while it is being set up again, and no other wallet missing keys', async () => {
    const again = await restoredWallet(kept)
    const [first = '', second = ''] = again.keys.map(({ key }) => key)

    expect(await isKept(kept, again.setup, [null, null, null])).toBe(true)
    expect(await isKept(kept, again.setup, [first, null, null])).toBe(true)
    expect(await isKept(kept, again.setup, [first, second, null])).toBe(true)
    expect(await isKept(kept, again.setup, [first, accountKey(7), null])).toBe(false)
    expect(await isKept(kept, again.setup, [second, first, null])).toBe(false)
    expect(await isKept(kept, setup, [keys[0] ?? '', null, null])).toBe(false)
    expect(await isKept(kept, { ...again.setup, context: 'wsh' }, [null, null, null])).toBe(false)
  })
  // The engine not loading, or stopping under another call, says nothing of the wallet. Read as
  // "another wallet", it would send a member off to a new link for a wallet nobody replaced.
  it('is no answer when the engine itself fails', async () => {
    const stopped = new EngineUnavailableError('The miniscript engine stopped. Try again.')

    vi.mocked(compilePolicy).mockRejectedValueOnce(stopped)
    await expect(isKept(kept, setup, keys)).rejects.toBe(stopped)

    vi.mocked(compilePolicy).mockRejectedValueOnce(stopped)
    await expect(isKept(kept, setup, [keys[0] ?? '', null, null])).rejects.toBe(stopped)

    expect(await isKept(kept, setup, keys)).toBe(true)
  })

  it('reads a copy with names from before a name could be refused', async () => {
    const named = { ...kept, keyNames: kept.keyNames.map(() => 'Cold') }
    const again = await restoredWallet(kept)

    expect(await isKept(named, again.setup, [again.keys[0]?.key ?? '', null, null])).toBe(true)
  })

  // The relay replays what a link holds ahead of anything the member posts there.
  it('counts a link as taken by any events with no setup among them, read or not', () => {
    expect(isTakenWithoutSetup(0, 0)).toBe(false)
    expect(isTakenWithoutSetup(1, 0)).toBe(true)
    expect(isTakenWithoutSetup(0, 1)).toBe(true)
  })
})
