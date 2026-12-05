import {
  memberStatement,
  miniscriptAccountPath,
  networks,
  privateKeysAt,
  signLegacyMessage,
} from '@saffron/core'
import {
  backupFile,
  compileWallet,
  shownKeyNames,
  type WalletAnalysis,
  type WalletBackup,
} from '@saffron/miniscript'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { signInFirstMessage } from '../src/account/session'
import {
  fullListMessage,
  keepBackup,
  keptWallet,
  loadWalletList,
  myKeysOf,
  rememberMyKey,
  rememberWallet,
  walletList,
} from '../src/account/wallet-list'
import { addedHereOf } from '../src/events/added-here'
import { createWallet } from '../src/events/create-wallet'
import { newWalletSecret, walletIdOf } from '../src/events/wallet-keys'
import { isKeptWallet } from '../src/setup/kept-wallet'
import { extendedKeyOf } from '../src/setup/key-expression'
import { openWithKey } from '../src/setup/open-backup'
import { restoredWallet, restoreWallet, setUpAgain, setUpAtNewLink } from '../src/setup/restore'
import { compileTextOf } from '../src/setup/setup-text'
import { compileOnce } from '../src/setup/wallet-setup'
import { loadEngine } from './engine'
import { foldWallet } from './posted-events'
import { addressSession, saffronSession } from './session-fixture'
import { accountKey, network, seed } from './wallet-fixtures'

vi.mock('../src/engine/engine-client', () => import('./engine-client-in-process'))
vi.mock('../src/events/create-wallet', () => ({ createWallet: vi.fn() }))
vi.mock('../src/account/account-api', () => ({}))

beforeAll(loadEngine)

const keys = [accountKey(0), accountKey(1), accountKey(2)]

function backupOf(
  policy: string,
  context: 'tr' | 'wsh',
  walletKeys = keys,
  namesOf: (analysis: WalletAnalysis) => string[] = (analysis) => shownKeyNames(analysis, []),
): WalletBackup {
  const analysis = compileWallet({ text: policy, keys: walletKeys, context, network })
  const { contents } = backupFile({
    name: 'Vault',
    network,
    analysis,
    keyNames: namesOf(analysis),
    createdAtHeight: 120,
  })

  return openWithKey(contents, walletKeys[1] ?? '').backup
}

describe('restoring a wallet from a backup', () => {
  it.each([
    ['tr', 'thresh(2,pk(@0),pk(@1),pk(@2))'],
    ['wsh', 'or(pk(@0),and(thresh(2,pk(@1),pk(@2)),older(4320)))'],
  ] as const)('sets up the same %s wallet with every key in a slot', async (context, policy) => {
    const backup = backupOf(policy, context)
    const { setup, keys: keyEvents } = await restoredWallet(backup)
    const { slots } = foldWallet([setup, ...keyEvents])
    const slotKeys = slots.map((slot) => slot?.key ?? '')

    expect(setup).toMatchObject({ name: 'Vault', network, context, createdAtHeight: 120 })
    expect(slots.every((slot) => slot?.source === 'backup')).toBe(true)
    expect(new Set(slotKeys)).toEqual(new Set(keys))
    expect(
      compileWallet({ text: compileTextOf(setup.text), keys: slotKeys, context, network })
        .descriptor,
    ).toBe(backup.descriptor)
  })

  it("remembers the opening key's slot as this account's own", async () => {
    const analysis = compileWallet({
      text: 'thresh(2,pk(@0),pk(@1),pk(@2))',
      keys,
      context: 'tr',
      network,
    })
    const { contents } = backupFile({
      name: 'Vault',
      network,
      analysis,
      keyNames: shownKeyNames(analysis, []),
      createdAtHeight: 120,
    })

    await loadWalletList(addressSession)

    const secret = await restoreWallet(openWithKey(contents, keys[2] ?? ''), addressSession)
    const posted = vi.mocked(createWallet).mock.calls[0]?.[2] ?? []
    const opener = posted.find((event) => event.kind === 'key' && event.key === keys[2])

    expect(opener?.kind).toBe('key')
    expect(myKeysOf(secret)).toEqual(
      new Map([[opener?.kind === 'key' ? opener.slot : -1, keys[2]]]),
    )
  })

  it('proves the opening key during setup when given a prove callback, and refuses a bad signature', async () => {
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5174' })

    const backup = backupOf('thresh(2,pk(@0),pk(@1),pk(@2))', 'tr')
    const secret = newWalletSecret()
    const author = 'M'.repeat(22)

    localStorage.clear()
    await loadWalletList(addressSession)
    vi.mocked(createWallet).mockClear()

    await restoreWallet(
      { backup, extendedKey: extendedKeyOf(keys[2] ?? '') },
      addressSession,
      secret,
      async (statement) => {
        const [privateKey] = privateKeysAt(seed, [
          miniscriptAccountPath(networks.regtest, 2),
        ]).values()

        return signLegacyMessage(memberStatement(statement), privateKey as Uint8Array)
      },
    )

    const [, , posted = [], afterReady] = vi.mocked(createWallet).mock.calls[0] ?? []
    const opener = posted.find((event) => event.kind === 'key' && event.key === keys[2])
    const ownSlot = opener?.kind === 'key' ? opener.slot : -1

    expect(afterReady).toBeTypeOf('function')

    const extra = await afterReady?.(author)

    expect(extra).toEqual([{ kind: 'member', slot: ownSlot, signature: expect.any(String) }])

    // A signature that doesn't match the opening key is refused before posting.
    vi.mocked(createWallet).mockClear()
    await restoreWallet(
      { backup, extendedKey: extendedKeyOf(keys[2] ?? '') },
      addressSession,
      newWalletSecret(),
      async () => 'bad-signature',
    )

    const badAfterReady = vi.mocked(createWallet).mock.calls[0]?.[3]

    expect(walletIdOf(secret)).toHaveLength(22)
    await expect(badAfterReady?.(author)).rejects.toThrow("doesn't prove the key in that slot")
  })

  // The wallet's page tells a wallet being set up again by the copy the list kept before its keys
  // came in, so the copy is there by the time the first event is posted.
  it("keeps the backup's copy in the account's list before the wallet is claimed", async () => {
    const backup = backupOf('thresh(2,pk(@0),pk(@1),pk(@2))', 'tr')
    let keptWhenClaimed: WalletBackup | null = null

    localStorage.clear()
    await loadWalletList(addressSession)
    vi.mocked(createWallet).mockImplementationOnce(async (claimed) => {
      keptWhenClaimed = keptWallet(claimed)
    })

    const secret = await restoreWallet(
      { backup, extendedKey: extendedKeyOf(keys[1] ?? '') },
      addressSession,
    )

    expect(keptWhenClaimed).toEqual(backup)
    expect(keptWallet(secret)).toEqual(backup)
  })

  // A backup may write the descriptor without its checksum, and the same wallet builds from it. The
  // list tells its wallet by the descriptor the engine builds from the events, so it keeps that one.
  it('keeps the descriptor as the engine writes it, which is how the list knows its wallet', async () => {
    const backup = backupOf('thresh(2,pk(@0),pk(@1),pk(@2))', 'tr')
    const [unchecked = ''] = backup.descriptor.split('#')

    localStorage.clear()
    await loadWalletList(addressSession)
    vi.mocked(createWallet).mockClear()

    const secret = await restoreWallet(
      { backup: { ...backup, descriptor: unchecked }, extendedKey: extendedKeyOf(keys[1] ?? '') },
      addressSession,
    )
    const [setup, ...keyEvents] = vi.mocked(createWallet).mock.calls[0]?.[2] ?? []
    const kept = keptWallet(secret)
    const slotKeys = keyEvents.flatMap((event) => (event.kind === 'key' ? [event.key] : []))

    expect(unchecked).not.toBe(backup.descriptor)
    expect(kept).toEqual(backup)
    expect(
      setup?.kind === 'setup' &&
        kept &&
        (await isKeptWallet(kept, setup, slotKeys, compileOnce(setup, slotKeys))),
    ).toBe(true)
  })

  // A set-up started under one account can end after another signed in, in the same tab.
  it("writes nothing to another account's list, and sets up no wallet", async () => {
    const backup = backupOf('thresh(2,pk(@0),pk(@1),pk(@2))', 'tr')

    localStorage.clear()
    await loadWalletList(addressSession)
    vi.mocked(createWallet).mockClear()

    await expect(
      restoreWallet({ backup, extendedKey: extendedKeyOf(keys[1] ?? '') }, saffronSession),
    ).rejects.toThrow(signInFirstMessage)
    await expect(setUpAtNewLink({ backup, myKeys: [] }, saffronSession)).rejects.toThrow(
      signInFirstMessage,
    )
    expect(walletList.value).toEqual([])
    expect(createWallet).not.toHaveBeenCalled()
  })

  it("sets a listed wallet up again under its own secret, where the account's key is its own again", async () => {
    const backup = backupOf('thresh(2,pk(@0),pk(@1),pk(@2))', 'tr')
    const secret = newWalletSecret()

    localStorage.clear()
    await loadWalletList(addressSession)
    await keepBackup(secret, backup)
    await rememberMyKey(secret, 'Vault', { slot: 7, key: keys[2] ?? '' })
    vi.mocked(createWallet).mockClear()

    const listed = walletList.value.find((wallet) => wallet.secret === secret)

    if (!listed) throw new Error('The wallet should be listed')

    await setUpAgain(listed, addressSession)

    const [claimedSecret, , posted = []] = vi.mocked(createWallet).mock.calls[0] ?? []
    const own = posted.find((event) => event.kind === 'key' && event.key === keys[2])

    expect(claimedSecret).toBe(secret)
    expect(posted[0]).toMatchObject({ kind: 'setup', name: 'Vault' })
    const slots = posted.flatMap((event) => (event.kind === 'key' ? [event] : []))
    const filled = Array.from(
      { length: slots.length },
      (_, position) => slots.find((event) => event.slot === position) ?? null,
    )

    expect(addedHereOf(myKeysOf(secret), filled)).toEqual(
      new Map([[own?.kind === 'key' ? own.slot : -1, keys[2]]]),
    )
  })

  it("sets a listed wallet up under a new link, with the account's keys its own there", async () => {
    const backup = backupOf('thresh(2,pk(@0),pk(@1),pk(@2))', 'tr')
    const secret = newWalletSecret()

    localStorage.clear()
    await loadWalletList(addressSession)
    await keepBackup(secret, backup)
    await rememberMyKey(secret, 'Vault', { slot: 7, key: keys[2] ?? '' })
    vi.mocked(createWallet).mockClear()

    const listed = walletList.value.find((wallet) => wallet.secret === secret)

    if (!listed) throw new Error('The wallet should be listed')

    const newSecret = await setUpAtNewLink(listed, addressSession)
    const [claimedSecret, , posted = []] = vi.mocked(createWallet).mock.calls[0] ?? []
    const own = posted.find((event) => event.kind === 'key' && event.key === keys[2])

    expect(newSecret).not.toBe(secret)
    expect(claimedSecret).toBe(newSecret)
    expect(posted[0]).toMatchObject({ kind: 'setup', name: 'Vault' })
    expect(myKeysOf(newSecret)).toEqual(new Map([[own?.kind === 'key' ? own.slot : -1, keys[2]]]))
    // The list has it at its new link with its copy, and the old entry stays, which keeps the old
    // link refused however it is reached.
    expect(walletList.value.map((wallet) => [wallet.secret, wallet.backup])).toEqual([
      [newSecret, backup],
      [secret, backup],
    ])
  })

  it('sets up no wallet when the list is full', async () => {
    const analysis = compileWallet({
      text: 'thresh(2,pk(@0),pk(@1),pk(@2))',
      keys,
      context: 'tr',
      network,
    })
    const { contents } = backupFile({
      name: 'Vault',
      network,
      analysis,
      keyNames: shownKeyNames(analysis, []),
      createdAtHeight: 120,
    })

    localStorage.clear()
    await loadWalletList(addressSession)

    for (let count = 0; count < 50; count += 1) await rememberWallet(newWalletSecret(), 'Full')

    vi.mocked(createWallet).mockClear()
    await expect(
      restoreWallet(openWithKey(contents, keys[0] ?? ''), addressSession),
    ).rejects.toThrow(fullListMessage)
    expect(createWallet).not.toHaveBeenCalled()
  })

  it('gives a key that two leaves use one slot', async () => {
    const backup = backupOf(
      'tr(@0/**,{pk(@1/**),and_v(v:pk(@1/**),older(10))})',
      'tr',
      keys.slice(0, 2),
    )
    const { setup, keys: keyEvents } = await restoredWallet(backup)
    const { slots } = foldWallet([setup, ...keyEvents])

    expect(slots.map((slot) => slot?.key)).toEqual(keys.slice(0, 2))
  })

  it('names each slot as the backup names its key', async () => {
    const names = ['Owner', 'Heir']
    const backup = backupOf(
      'tr(@0/**,and_v(v:pk(@1/**),older(10)))',
      'tr',
      keys.slice(0, 2),
      (analysis) => analysis.keys.map((key) => names[keys.indexOf(key.expression)] ?? ''),
    )
    const { setup, keys: keyEvents } = await restoredWallet(backup)

    expect(keyEvents.map((event) => event.key)).toEqual(keys.slice(0, 2))
    expect(setup.keyNames).toEqual(names)
  })

  it('leaves a key the backup only showed a name for unnamed', async () => {
    const backup = backupOf('and(pk(@0),pk(@1))', 'tr', keys.slice(0, 2), (analysis) =>
      analysis.keys.map((key, position) => (key.unspendable ? '' : `Key @${position}`)),
    )
    const { setup } = await restoredWallet(backup)

    expect(backup.keyNames).toEqual(['', 'Key @1', 'Key @2'])
    expect(setup.keyNames).toEqual(['', ''])
  })
})

describe('opening a backup with a key', () => {
  let analysis: WalletAnalysis
  let contents: string

  beforeAll(() => {
    analysis = compileWallet({
      text: 'thresh(2,pk(@0),pk(@1),pk(@2))',
      keys,
      context: 'tr',
      network,
    })
    contents = backupFile({
      name: 'Vault',
      network,
      analysis,
      keyNames: shownKeyNames(analysis, []),
      createdAtHeight: 120,
    }).contents
  })

  it("opens with any cosigner's key, written as other wallets write it", () => {
    expect(openWithKey(contents, keys[0] ?? '').backup.descriptor).toBe(analysis.descriptor)
    expect(openWithKey(contents, (keys[2] ?? '').replaceAll("'", 'h')).backup.name).toBe('Vault')
  })

  it("refuses a key that isn't the wallet's", () => {
    expect(() => openWithKey(contents, accountKey(5))).toThrow("This key doesn't open the backup")
    expect(() => openWithKey(contents, 'tpub')).toThrow('Paste a key with its origin')
  })

  it('refuses a file that is not a backup', () => {
    expect(() => openWithKey('{"format":"saffron-miniscript-wallet"}', keys[0] ?? '')).toThrow(
      'not a BIP138 backup',
    )
  })
})
