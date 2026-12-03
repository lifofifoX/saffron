import type { WalletBackup } from '@saffron/miniscript'
import { signInAgainMessage } from '@saffron/relay/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SaffronWallet } from '../src/account/saffron-wallets'
import { newWalletSecret } from '../src/events/wallet-keys'
import { addressSession, saffronSession } from './session-fixture'
import { accountKey } from './wallet-fixtures'

const vaultBackup: WalletBackup = {
  name: 'Vault',
  network: 'regtest',
  descriptor: `wsh(multi(2,${accountKey(0)}/<0;1>/*,${accountKey(1)}/<0;1>/*))#abcdefgh`,
  keyNames: ['Alice', ''],
  createdAtHeight: 120,
}

const page = (hash: string) => `http://127.0.0.1:5174/#${hash}`

// The modules read the browser's storage as they load, as after a reload.
async function loaded() {
  vi.resetModules()

  return import('../src/account/saffron-wallets')
}

const storedWallets = () => localStorage.getItem('saffron-portal-saffron-wallets')
const named = (): SaffronWallet[] => [
  { saffronWalletId: 'a', name: 'Vault', secret: newWalletSecret(), backup: vaultBackup },
]
const signedOut = () => new Response(null, { status: 204 })
const unknownSession = () => Response.json({ error: signInAgainMessage }, { status: 401 })

// A tab signed in with Saffron, keeping the wallets it named, and a relay that answers each call
// with `answer`.
async function signedIn(answer: () => Response) {
  localStorage.setItem('saffron-portal-session', JSON.stringify(saffronSession))
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5174' })
  vi.stubGlobal('fetch', async () => answer())

  const wallets = await loaded()

  wallets.keepSaffronWallets(saffronSession.account, named())

  return {
    ...wallets,
    ...(await import('../src/account/sign-in')),
    ...(await import('../src/account/account-api')),
  }
}

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe("Saffron's wallets", () => {
  it('keeps the ones on the network the portal runs, with the secret each invite link names', async () => {
    const { saffronWalletsOf } = await loaded()
    const secret = newWalletSecret()

    const vault = { walletId: 'a', name: 'Vault', network: 'regtest', inviteLink: page(secret) }

    expect(
      saffronWalletsOf([
        vault,
        { walletId: 'b', name: 'Old', network: 'regtest', inviteLink: page('not-a-secret') },
        { walletId: 'c', name: 'Treasury', network: 'mainnet', inviteLink: null },
        { walletId: 'd', name: 'Elsewhere', network: 'signet', inviteLink: null },
      ]),
    ).toEqual([
      { saffronWalletId: 'a', name: 'Vault', secret, backup: null },
      { saffronWalletId: 'b', name: 'Old', secret: null, backup: null },
    ])
    expect(() => saffronWalletsOf([{ walletId: 'a', name: 'Vault' }])).toThrow("can't be read")
    expect(() => saffronWalletsOf(undefined)).toThrow("can't be read")
  })

  // A link is held to the wallet Saffron keeps it for, so each comes with that wallet.
  it('keeps the wallet Saffron names for each invite link, and none without a link', async () => {
    const { saffronWalletsOf } = await loaded()
    const secret = newWalletSecret()
    const vault = { walletId: 'a', name: 'Vault', network: 'regtest', inviteLink: page(secret) }

    expect(
      saffronWalletsOf([
        { ...vault, backup: vaultBackup },
        { ...vault, walletId: 'b', inviteLink: null, backup: vaultBackup },
      ]),
    ).toEqual([
      { saffronWalletId: 'a', name: 'Vault', secret, backup: vaultBackup },
      { saffronWalletId: 'b', name: 'Vault', secret: null, backup: null },
    ])
    expect(() =>
      saffronWalletsOf([{ ...vault, backup: { ...vaultBackup, network: 'mainnet' } }]),
    ).toThrow("can't be read")
    expect(() => saffronWalletsOf([{ ...vault, backup: { name: 'Vault' } }])).toThrow(
      "can't be read",
    )
  })

  it("reads what a browser kept when Saffron's ID was the wallet's only one", async () => {
    localStorage.setItem('saffron-portal-session', JSON.stringify(saffronSession))
    localStorage.setItem(
      'saffron-portal-saffron-wallets',
      JSON.stringify({
        account: saffronSession.account,
        wallets: [{ walletId: 'a', name: 'Vault', secret: null }],
      }),
    )

    expect((await loaded()).saffronWallets.value).toEqual([
      { saffronWalletId: 'a', name: 'Vault', secret: null, backup: null },
    ])
  })

  it('keeps them for the account that signed in, with each new invite link, until it signs out', async () => {
    const secret = newWalletSecret()

    localStorage.setItem('saffron-portal-session', JSON.stringify(saffronSession))

    const first = await loaded()

    first.keepSaffronWallets(saffronSession.account, [
      { saffronWalletId: 'a', name: 'Vault', secret: null, backup: null },
    ])
    first.linkSaffronWallet('a', secret, vaultBackup)

    expect((await loaded()).saffronWallets.value).toEqual([
      { saffronWalletId: 'a', name: 'Vault', secret, backup: vaultBackup },
    ])

    localStorage.setItem('saffron-portal-session', JSON.stringify(addressSession))

    expect((await loaded()).saffronWallets.value).toEqual([])

    localStorage.setItem('saffron-portal-session', JSON.stringify(saffronSession))

    const last = await loaded()

    last.forgetSaffronWallets()

    expect(last.saffronWallets.value).toEqual([])
    expect((await loaded()).saffronWallets.value).toEqual([])
  })

  // Every tab shares the browser's storage, and a sign-in replaces what an earlier one kept.
  it("links a new invite link in this tab's own list, never in another account's kept since", async () => {
    const tab = await signedIn(signedOut)
    const ours = tab.saffronWallets.value
    const another = {
      ...saffronSession,
      account: `saffron-${'cd'.repeat(32)}`,
      session: 'U'.repeat(43),
    }
    const theirs = JSON.stringify({ account: another.account, wallets: named() })
    const secret = newWalletSecret()

    localStorage.setItem('saffron-portal-session', JSON.stringify(another))
    localStorage.setItem('saffron-portal-saffron-wallets', theirs)
    tab.linkSaffronWallet('a', secret, vaultBackup)

    expect(storedWallets()).toBe(theirs)
    expect(tab.saffronWallets.value).toEqual([{ ...ours[0], secret, backup: vaultBackup }])
  })
})

// Each holds an invite link's secret and the wallet's descriptor and keys.
describe("Saffron's wallets go with the session they were named in", () => {
  it('when the account signs out', async () => {
    const tab = await signedIn(signedOut)

    await tab.signOut(saffronSession)

    expect(tab.saffronWallets.value).toEqual([])
    expect(storedWallets()).toBeNull()
  })

  // The relay answers a session it no longer knows with 401, which ends it here before the call
  // fails.
  it('when the relay no longer knows the session that signs out', async () => {
    const tab = await signedIn(unknownSession)

    await expect(tab.signOut(saffronSession)).rejects.toThrow(signInAgainMessage)

    expect(tab.saffronWallets.value).toEqual([])
    expect(storedWallets()).toBeNull()
  })

  it('when the relay ends the session on any other call', async () => {
    const tab = await signedIn(unknownSession)

    await expect(tab.readWalletList(saffronSession)).rejects.toThrow(signInAgainMessage)

    expect(tab.saffronWallets.value).toEqual([])
    expect(storedWallets()).toBeNull()
  })

  it('when the session expired before the page loaded', async () => {
    const expired = { ...saffronSession, expiresAt: Date.now() - 1 }

    localStorage.setItem('saffron-portal-session', JSON.stringify(expired))
    localStorage.setItem(
      'saffron-portal-saffron-wallets',
      JSON.stringify({ account: expired.account, wallets: named() }),
    )

    expect((await loaded()).saffronWallets.value).toEqual([])
    expect(storedWallets()).toBeNull()
  })

  // Every tab shares the browser's storage, and a sign-in replaces what an earlier one kept.
  it('but not with those of a sign-in in another tab since', async () => {
    const tab = await signedIn(signedOut)
    const another = { ...saffronSession, session: 'U'.repeat(43) }
    const theirs = named()

    localStorage.setItem('saffron-portal-session', JSON.stringify(another))
    localStorage.setItem(
      'saffron-portal-saffron-wallets',
      JSON.stringify({ account: another.account, wallets: theirs }),
    )
    await tab.signOut(saffronSession)

    expect(tab.saffronWallets.value).toEqual([])
    expect((await loaded()).saffronWallets.value).toEqual(theirs)
  })
})
