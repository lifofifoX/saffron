import * as core from '@saffron/core'
import { masterFingerprint, mnemonicToSeed } from '@saffron/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { appState } from '../src/background/services/app-state'
import { currentReceiveAddresses, newReceiveAddress } from '../src/background/services/receive'
import {
  createVault,
  createVaultWithPasskey,
  LockedError,
  lock,
  onLock,
  onUnlock,
  unlock,
  vaultStatus,
} from '../src/background/services/session'
import { syncActiveWallet } from '../src/background/services/sync'
import { resetVault } from '../src/background/services/vault-reset'
import {
  addMnemonicWallet,
  addPrivateKeyWallet,
  removeWallet,
  renameWallet,
  requireActiveWallet,
  selectWallet,
} from '../src/background/services/wallets'
import { loadWalletState, updateWalletState } from '../src/background/state/state-store'
import { sessionKeys } from '../src/shared/storage-keys'
import { installFakeChain } from './fake-chain'
import { syncedAddresses } from './service-setup'

const password = 'correct horse battery'
const mnemonic =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

async function resetBrowser(): Promise<void> {
  await lock()
  fakeBrowser.reset()
}

async function storedText(): Promise<string> {
  return JSON.stringify(await fakeBrowser.storage.local.get(null))
}

describe('vault session', () => {
  beforeEach(resetBrowser)

  it('creates, locks and unlocks a vault', async () => {
    await createVault(password)
    expect(await vaultStatus()).toMatchObject({ exists: true, unlocked: true, hasPassword: true })

    await lock()
    expect((await vaultStatus()).unlocked).toBe(false)
    await expect(requireActiveWallet()).rejects.toThrow(LockedError)
    await expect(unlock('wrong password!')).rejects.toThrow()

    await unlock(password)
    expect((await vaultStatus()).unlocked).toBe(true)
  })

  it('tells the toolbar icon and the auto-lock alarm when a session starts and when it locks', async () => {
    const events: string[] = []

    onUnlock(() => events.push('unlocked'))
    onLock(() => events.push('locked'))
    await createVault(password)
    await lock()
    await unlock(password)

    expect(events).toEqual(['unlocked', 'locked', 'unlocked'])
  })

  it('keeps only snapshots through a lock, shows none while locked, and drops them on reset', async () => {
    const snapshotKey = sessionKeys.snapshot('wallet', 'regtest')

    await createVault(password)
    await fakeBrowser.storage.session.set({
      [snapshotKey]: { syncedAt: 1 },
      [sessionKeys.pendingPlan]: { planId: 'plan' },
    })
    await lock()

    expect(Object.keys(await fakeBrowser.storage.session.get(null))).toEqual([snapshotKey])
    expect(await appState()).toMatchObject({ vault: { unlocked: false }, activeWalletId: null })

    await unlock(password)
    await resetVault()

    expect(await fakeBrowser.storage.session.get(null)).toEqual({})
  })

  it('rejects a short password', async () => {
    await expect(createVault('short')).rejects.toThrow()
    expect((await vaultStatus()).exists).toBe(false)
  })

  it('does not publish a session key if lock() runs while unlock() is deriving the key', async () => {
    await createVault(password)
    await lock()

    const originalGet = fakeBrowser.storage.local.get.bind(fakeBrowser.storage.local)
    let enteredRead = () => {}
    const readEntered = new Promise<void>((resolve) => {
      enteredRead = resolve
    })
    let releaseRead = () => {}
    const readBlocked = new Promise<void>((resolve) => {
      releaseRead = resolve
    })

    vi.spyOn(fakeBrowser.storage.local, 'get').mockImplementationOnce(async (keys?: unknown) => {
      enteredRead()
      await readBlocked
      return originalGet(keys as never)
    })

    const unlocking = unlock(password)

    await readEntered
    await lock()
    releaseRead()

    await expect(unlocking).rejects.toThrow(LockedError)
    expect(await fakeBrowser.storage.session.get(sessionKeys.dataKey)).toEqual({})
    expect((await vaultStatus()).unlocked).toBe(false)
  })

  it('does not publish a newly created vault session if lock() runs during password or passkey creation', async () => {
    const originalGet = fakeBrowser.storage.local.get.bind(fakeBrowser.storage.local)
    let enteredRead = () => {}
    const readEntered = new Promise<void>((resolve) => {
      enteredRead = resolve
    })
    let releaseRead = () => {}
    const readBlocked = new Promise<void>((resolve) => {
      releaseRead = resolve
    })

    vi.spyOn(fakeBrowser.storage.local, 'get').mockImplementationOnce(async (keys?: unknown) => {
      enteredRead()
      await readBlocked
      return originalGet(keys as never)
    })

    const creating = createVault(password)

    await readEntered
    await lock()
    releaseRead()

    await expect(creating).rejects.toThrow(LockedError)
    expect(await fakeBrowser.storage.session.get(sessionKeys.dataKey)).toEqual({})
    expect((await vaultStatus()).exists).toBe(false)

    // Same guard for passkey creation.
    let enteredPasskey = () => {}
    const passkeyEntered = new Promise<void>((resolve) => {
      enteredPasskey = resolve
    })
    let releasePasskey = () => {}
    const passkeyBlocked = new Promise<void>((resolve) => {
      releasePasskey = resolve
    })

    vi.spyOn(fakeBrowser.storage.local, 'get').mockImplementationOnce(async (keys?: unknown) => {
      enteredPasskey()
      await passkeyBlocked
      return originalGet(keys as never)
    })

    const creatingPasskey = createVaultWithPasskey({
      credentialId: 'cred-1',
      prfSalt: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      prfOutput: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
      label: 'Key',
    })

    await passkeyEntered
    await lock()
    releasePasskey()

    await expect(creatingPasskey).rejects.toThrow(LockedError)
    expect(await fakeBrowser.storage.session.get(sessionKeys.dataKey)).toEqual({})
    expect((await vaultStatus()).exists).toBe(false)
  })

  it('emits no unlock or lock session change when persisting a newly created vault fails', async () => {
    const changes: string[][] = []

    fakeBrowser.storage.session.onChanged.addListener((diff) => {
      changes.push(Object.keys(diff))
    })
    vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValueOnce(new Error('Disk full'))

    await expect(createVault(password)).rejects.toThrow('Disk full')
    expect(changes).toEqual([])
    expect(await fakeBrowser.storage.session.get(sessionKeys.dataKey)).toEqual({})
  })
})

describe('wallets', () => {
  beforeEach(async () => {
    await resetBrowser()
    await createVault(password)
  })

  it('adds wallets without storing secrets in the clear', async () => {
    const seedWallet = await addMnemonicWallet({ name: '', mnemonic, passphrase: '' })
    const keyWallet = await addPrivateKeyWallet({
      name: 'Imported',
      privateKey: '0000000000000000000000000000000000000000000000000000000000000001',
      scriptType: 'p2wpkh',
    })
    const expectedFingerprint = masterFingerprint(await mnemonicToSeed(mnemonic, ''))

    expect(seedWallet).toMatchObject({
      name: 'Wallet 1',
      kind: 'mnemonic',
      fingerprint: expectedFingerprint,
    })
    expect(keyWallet).toMatchObject({ name: 'Imported', kind: 'private-key' })
    expect(keyWallet.fingerprint).toBeUndefined()
    expect((await requireActiveWallet()).id).toBe(keyWallet.id)

    const stored = await storedText()

    expect(stored).not.toContain('abandon')
    expect(stored).not.toContain('0000000000000000000000000000000000000000000000000000000000000001')
  })

  it('backfills and persists the master fingerprint on recovery phrases saved before it was kept', async () => {
    const seedWallet = await addMnemonicWallet({ name: 'Hot', mnemonic, passphrase: '' })
    const expectedFingerprint = masterFingerprint(await mnemonicToSeed(mnemonic, ''))

    await updateWalletState((state) => ({
      state: {
        ...state,
        wallets: state.wallets.map((wallet) => {
          if (wallet.kind !== 'mnemonic') return wallet

          const { fingerprint: _dropped, ...withoutFingerprint } = wallet

          return withoutFingerprint
        }),
      },
      result: undefined,
    }))

    expect(
      (await loadWalletState()).wallets.find((wallet) => wallet.id === seedWallet.id),
    ).not.toHaveProperty('fingerprint')

    const { wallets } = await appState()

    expect(wallets.find((wallet) => wallet.id === seedWallet.id)?.fingerprint).toBe(
      expectedFingerprint,
    )
    expect(
      (await loadWalletState()).wallets.find((wallet) => wallet.id === seedWallet.id),
    ).toMatchObject({ fingerprint: expectedFingerprint })
  })

  it('lists each imported key’s address before a sync, including an inactive wallet', async () => {
    const privateKey = '1'.padStart(64, '0')

    await addPrivateKeyWallet({ name: 'Segwit', privateKey, scriptType: 'p2wpkh' })
    await addPrivateKeyWallet({ name: 'Legacy', privateKey, scriptType: 'p2pkh' })

    const { wallets } = await appState()

    expect(wallets.map((wallet) => wallet.singleAddress)).toEqual([
      'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080',
      'mrCDrCybB6J1vRfbwM5hemdJz73FwDBC8r',
    ])
  })

  it('refuses to add the same seed twice', async () => {
    await addMnemonicWallet({ name: 'First', mnemonic, passphrase: '' })

    await expect(addMnemonicWallet({ name: 'Again', mnemonic, passphrase: '' })).rejects.toThrow(
      'already added as First',
    )
  })

  it('wipes the bytes of a private key once it is added, and when it is refused as already added', async () => {
    const parsed = vi.spyOn(core, 'parsePrivateKey')
    const privateKey = '1'.padStart(64, '0')

    await addPrivateKeyWallet({ name: 'First', privateKey, scriptType: 'p2wpkh' })
    await expect(
      addPrivateKeyWallet({ name: 'Again', privateKey, scriptType: 'p2wpkh' }),
    ).rejects.toThrow('already added as First')

    expect(parsed.mock.results.map((result) => result.value.privateKey)).toEqual([
      new Uint8Array(32),
      new Uint8Array(32),
    ])

    parsed.mockRestore()
  })

  it('adds a 24-word seed', async () => {
    const wallet = await addMnemonicWallet({
      name: '',
      mnemonic: `${'abandon '.repeat(23)}art`,
      passphrase: '',
    })

    expect(wallet).toMatchObject({ kind: 'mnemonic' })
    expect((await requireActiveWallet()).id).toBe(wallet.id)
  })

  it('switches and removes wallets', async () => {
    const first = await addMnemonicWallet({ name: 'First', mnemonic, passphrase: '' })
    const second = await addMnemonicWallet({ name: 'Second', mnemonic, passphrase: 'extra' })

    await selectWallet(first.id)
    expect((await requireActiveWallet()).id).toBe(first.id)

    await removeWallet(first.id)
    expect((await requireActiveWallet()).id).toBe(second.id)
    expect(await storedText()).not.toContain(`wallet-secret:${first.id}`)
  })

  it('renames a wallet, and refuses an empty, overlong or unknown one', async () => {
    const wallet = await addMnemonicWallet({ name: '', mnemonic, passphrase: '' })

    await renameWallet(wallet.id, '  Savings  ')
    expect((await requireActiveWallet()).name).toBe('Savings')

    await expect(renameWallet(wallet.id, '   ')).rejects.toThrow('Enter a wallet name')
    await expect(renameWallet(wallet.id, 'x'.repeat(65))).rejects.toThrow('at most 64')
    await expect(renameWallet('missing', 'Savings')).rejects.toThrow('Unknown wallet')
    expect((await requireActiveWallet()).name).toBe('Savings')
  })
})

describe('receive addresses', () => {
  beforeEach(async () => {
    await resetBrowser()
    installFakeChain()
    await createVault(password)
    await addMnemonicWallet({ name: '', mnemonic, passphrase: '' })
    await syncActiveWallet()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps showing the issued address until a new one is requested', async () => {
    const first = await syncedAddresses(currentReceiveAddresses())
    const again = await currentReceiveAddresses()
    const next = await syncedAddresses(newReceiveAddress())

    expect(first.ordinals).toMatch(/^bcrt1p/)
    expect(first.payment).toMatch(/^bcrt1q/)
    expect(again).toEqual(first)
    expect(next.ordinals).toBe(first.ordinals)
    expect(next.payment).not.toBe(first.payment)
    expect(await currentReceiveAddresses()).toEqual(next)
  })

  it('stops issuing addresses past the gap limit', async () => {
    await currentReceiveAddresses()

    for (let issued = 1; issued < 20; issued += 1) await newReceiveAddress()

    await expect(newReceiveAddress()).rejects.toThrow(core.receiveWindowFullMessage)
  })

  it('gives a single-address wallet one address for everything, before any sync', async () => {
    await addPrivateKeyWallet({
      name: '',
      privateKey: '0000000000000000000000000000000000000000000000000000000000000001',
      scriptType: 'p2tr',
    })

    const addresses = await syncedAddresses(currentReceiveAddresses())

    expect(addresses.payment).toBe(addresses.ordinals)
    expect(await newReceiveAddress()).toEqual(addresses)
  })
})
