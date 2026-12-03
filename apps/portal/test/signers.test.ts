import {
  accountId,
  addressAccount,
  createStandardAccount,
  type MemberStatement,
  memberStatement,
  networks,
  paymentAddress,
} from '@saffron/core'
import { type LedgerSession, withLedger } from '@saffron/ledger'
import type { SaffronProvider } from '@saffron/provider'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { postSignIn } from '../src/account/account-api'
import { saffronWallets } from '../src/account/saffron-wallets'
import { currentSession } from '../src/account/session'
import { signInWith } from '../src/account/sign-in'
import { portalNetwork } from '../src/config'
import { newWalletSecret } from '../src/events/wallet-keys'
import { signInTextOnLedger } from '../src/ledger/ledger-sign-in'
import {
  checkLedgerCanSign,
  ledgerKey,
  registeredWallet,
  signOnLedger,
  signWithLedgerKey,
} from '../src/ledger/ledger-wallet'
import { requireSaffron, saffronInBrowser } from '../src/saffron'
import { normalizedKey } from '../src/setup/key-expression'
import { signaturesFromPsbt } from '../src/signers/file-signer'
import { ledgerSigner } from '../src/signers/ledger-signer'
import { saffronSigner } from '../src/signers/saffron-signer'
import type { SigningRequest } from '../src/signers/signer'
import { availableSigners, signerChoices } from '../src/signers/signers'
import { requestWithFunding } from '../src/spend/proposal-actions'
import type { ProposalView } from '../src/spend/proposal-views'
import { addressSession, saffronSession } from './session-fixture'
import { accountKey, network, seed } from './wallet-fixtures'

vi.mock('@saffron/ledger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@saffron/ledger')>()),
  withLedger: vi.fn(),
}))
vi.mock('../src/account/account-api', () => ({ postSignIn: vi.fn() }))
vi.mock('../src/engine/engine-client', () => ({}))
vi.mock('../src/ledger/ledger-sign-in', () => ({ signInTextOnLedger: vi.fn() }))
vi.mock('../src/ledger/ledger-wallet', () => ({
  checkLedgerCanSign: vi.fn(),
  ledgerKey: vi.fn(),
  registeredWallet: vi.fn(),
  signOnLedger: vi.fn(),
  signWithLedgerKey: vi.fn(),
}))
vi.mock('../src/saffron', () => ({ requireSaffron: vi.fn(), saffronInBrowser: vi.fn() }))
vi.mock('../src/signers/file-signer', () => ({ signaturesFromPsbt: vi.fn() }))
vi.mock('../src/spend/proposal-actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/spend/proposal-actions')>()),
  requestWithFunding: vi.fn(),
}))

const statement: MemberStatement = {
  portal: 'http://127.0.0.1:5174',
  walletId: 'AAAAAAAAAAAAAAAAAAAAAA',
  author: 'BBBBBBBBBBBBBBBBBBBBBB',
  slot: 1,
}
const path = { signers: [], lockTime: 0 }
const view = {
  proposal: { txid: 'ab'.repeat(32), transaction: '0200' },
  signable: { path, collected: { signatures: [{ input: 0, key: 2, signature: 'ee' }] } },
} as unknown as ProposalView
const analysis = { checksum: 'abcdefgh' } as unknown as SigningRequest['analysis']
const request: SigningRequest = { view, network, walletName: 'Vault', analysis }
const signatures = [{ input: 0, key: 1, signature: 'cd' }]
const signed = { kind: 'signatures' as const, txid: view.proposal.txid, signatures }
const secret = newWalletSecret()
const session = { network } as LedgerSession
const saffron = {
  getMiniscriptKey: vi.fn(
    async (): Promise<{ key: string; signature?: string }> => ({
      key: accountKey(0).replaceAll("'", 'h'),
    }),
  ),
  proveMiniscriptKey: vi.fn(async () => ({ signature: 'proof' })),
  signMiniscriptTransaction: vi.fn(async () => ({ signatures })),
  signInToPortal: vi.fn(async () => ({
    account: 'saffron-account',
    signature: 'signed',
    listKey: 'list-key',
    fingerprint: '73c5da0a' as string | undefined,
    wallets: [
      {
        walletId: 'vault',
        name: 'Vault',
        network,
        inviteLink: `http://127.0.0.1:5174/#${secret}`,
      },
    ],
  })),
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireSaffron).mockReturnValue(saffron as unknown as SaffronProvider)
  vi.mocked(withLedger).mockImplementation(async (_network, _mode, action) => action(session))
})

afterEach(() => {
  vi.unstubAllGlobals()
  currentSession.value = null
})

describe('the Saffron signer', () => {
  it("gives Saffron's next key in the portal's spelling, and refuses one it can't read", async () => {
    expect(await saffronSigner.key(network, 0)).toEqual({ key: normalizedKey(accountKey(0)) })
    expect(saffron.getMiniscriptKey).toHaveBeenCalledWith({ network })

    saffron.getMiniscriptKey.mockResolvedValueOnce({ key: 'xpub' })

    await expect(saffronSigner.key(network, 0)).rejects.toThrow(
      "Saffron returned a key the portal can't read: xpub",
    )
  })

  it('proves the key in the same approval for an account that signed in with Saffron', async () => {
    currentSession.value = saffronSession
    saffron.getMiniscriptKey.mockResolvedValueOnce({
      key: accountKey(0),
      signature: 'bundled-proof',
    })

    expect(await saffronSigner.key(network, 0, statement)).toEqual({
      key: normalizedKey(accountKey(0)),
      signature: 'bundled-proof',
    })
    expect(saffron.getMiniscriptKey).toHaveBeenLastCalledWith({
      network,
      statement: memberStatement(statement),
    })
  })

  // Saffron refuses a statement from a portal it doesn't trust, and only its own sign-in trusts one.
  it('shares the key alone for an account that signed in another way', async () => {
    currentSession.value = addressSession

    expect(await saffronSigner.key(network, 0, statement)).toEqual({
      key: normalizedKey(accountKey(0)),
    })
    expect(saffron.getMiniscriptKey).toHaveBeenLastCalledWith({ network })
  })

  it('has Saffron sign the member statement with the key', async () => {
    expect(await saffronSigner.prove(network, accountKey(0), statement)).toBe('proof')
    expect(saffron.proveMiniscriptKey).toHaveBeenCalledWith({
      network,
      key: accountKey(0),
      statement: memberStatement(statement),
    })
  })

  it("hands Saffron the proposal's transaction and path, and no proposal that takes no signatures", async () => {
    expect(await saffronSigner.sign(request)).toEqual(signed)
    expect(saffron.signMiniscriptTransaction).toHaveBeenCalledWith({
      network,
      transaction: '0200',
      path,
    })

    await expect(
      saffronSigner.sign({ ...request, view: { ...view, signable: null } }),
    ).rejects.toThrow('This proposal no longer takes signatures')
    expect(saffron.signMiniscriptTransaction).toHaveBeenCalledTimes(1)
  })

  it("signs in with Saffron's account, its list key, fingerprint and the wallets it names", async () => {
    expect(await saffronSigner.signIn('text')).toEqual({
      account: 'saffron-account',
      signature: 'signed',
      listKey: 'list-key',
      fingerprint: '73c5da0a',
      saffronWallets: [{ saffronWalletId: 'vault', name: 'Vault', secret, backup: null }],
    })
    expect(saffron.signInToPortal).toHaveBeenCalledWith({ challenge: 'text' })

    // An older Saffron that omits the fingerprint is refused.
    saffron.signInToPortal.mockResolvedValueOnce({
      account: 'saffron-account',
      signature: 'signed',
      listKey: 'list-key',
      fingerprint: undefined,
      wallets: [],
    })
    await expect(saffronSigner.signIn('text')).rejects.toThrow('Update Saffron to sign in.')

    // A malformed fingerprint is refused.
    saffron.signInToPortal.mockResolvedValueOnce({
      account: 'saffron-account',
      signature: 'signed',
      listKey: 'list-key',
      fingerprint: '73C5DA0A',
      wallets: [],
    })
    await expect(saffronSigner.signIn('text')).rejects.toThrow(
      "Saffron returned a fingerprint the portal can't read.",
    )
  })
})

describe('the Ledger signer', () => {
  it('has the person pick the device a key comes from, at the account they chose', async () => {
    vi.mocked(ledgerKey).mockResolvedValue(accountKey(2).replaceAll("'", 'h'))

    expect(await ledgerSigner.key(network, 2)).toEqual({ key: normalizedKey(accountKey(2)) })
    expect(withLedger).toHaveBeenCalledWith(network, 'pick', expect.any(Function))
    expect(ledgerKey).toHaveBeenCalledWith(session, 2)

    await expect(ledgerSigner.key(network, 1.5)).rejects.toThrow(
      'Enter an account number, such as 0',
    )
    expect(withLedger).toHaveBeenCalledTimes(1)

    vi.mocked(ledgerKey).mockResolvedValue('xpub')

    await expect(ledgerSigner.key(network, 2)).rejects.toThrow(
      "The Ledger returned a key the portal can't read: xpub",
    )
  })

  it('signs the member statement with the key, on a device the browser may already use', async () => {
    vi.mocked(signWithLedgerKey).mockResolvedValue('proof')

    expect(await ledgerSigner.prove(network, accountKey(0), statement)).toBe('proof')
    expect(withLedger).toHaveBeenCalledWith(network, 'allowed-or-pick', expect.any(Function))
    expect(signWithLedgerKey).toHaveBeenCalledWith(
      session,
      accountKey(0),
      memberStatement(statement),
    )
  })

  it("checks the device can sign before it signs, and counts its signatures as a signed PSBT's", async () => {
    const registered = { policy: {}, hmac: {} } as Awaited<ReturnType<typeof registeredWallet>>
    const signedPsbt = new Uint8Array([1, 2, 3])
    const calls: string[] = []

    vi.mocked(checkLedgerCanSign).mockImplementation(async () => {
      calls.push('check')
    })
    vi.mocked(registeredWallet).mockResolvedValue(registered)
    vi.mocked(requestWithFunding).mockResolvedValue({ psbt: 'funded' } as never)
    vi.mocked(signOnLedger).mockImplementation(async () => {
      calls.push('sign')

      return signedPsbt
    })
    vi.mocked(signaturesFromPsbt).mockResolvedValue(signed)

    expect(await ledgerSigner.sign(request)).toEqual(signed)
    expect(calls).toEqual(['check', 'sign'])
    expect(withLedger).toHaveBeenCalledWith(network, 'allowed-or-pick', expect.any(Function))
    expect(checkLedgerCanSign).toHaveBeenCalledWith(session, analysis, path, [2])
    expect(registeredWallet).toHaveBeenCalledWith(session, 'Vault', analysis)
    expect(signOnLedger).toHaveBeenCalledWith(session, registered, 'funded')
    expect(signaturesFromPsbt).toHaveBeenCalledWith(view, signedPsbt)
  })

  it("signs in as its first payment address's account, keeping its fingerprint and no list key or wallets", async () => {
    const { address } = paymentAddress(createStandardAccount(seed, networks.regtest), 'receive', 0)

    vi.mocked(signInTextOnLedger).mockResolvedValue({
      address,
      signature: 'signed',
      fingerprint: '73c5da0a',
    })

    expect(await ledgerSigner.signIn('text')).toEqual({
      account: accountId(addressAccount(address)),
      signature: 'signed',
      listKey: null,
      fingerprint: '73c5da0a',
      saffronWallets: [],
    })
    expect(withLedger).toHaveBeenCalledWith(portalNetwork, 'allowed-or-pick', expect.any(Function))
    expect(signInTextOnLedger).toHaveBeenCalledWith(session, 'text')

    vi.mocked(signInTextOnLedger).mockResolvedValueOnce({
      address,
      signature: 'signed',
      fingerprint: '73C5DA0A',
    })
    await expect(ledgerSigner.signIn('text')).rejects.toThrow(
      "The Ledger returned a fingerprint the portal can't read.",
    )
  })
})

describe('the signers a browser offers', () => {
  it('names each as its buttons do', () => {
    expect(saffronSigner).toMatchObject({
      id: 'saffron',
      name: 'Saffron',
      nameWithArticle: 'Saffron',
      preferred: true,
      keySource: 'saffron',
      asksAccount: false,
    })
    expect(ledgerSigner).toMatchObject({
      id: 'ledger',
      name: 'Ledger',
      nameWithArticle: 'a Ledger',
      preferred: false,
      keySource: 'ledger',
      asksAccount: true,
    })
  })

  it('lists Saffron first, then a Ledger, each only where the page can call it', () => {
    const offered = () => availableSigners().map((signer) => signer.id)

    vi.mocked(saffronInBrowser).mockReturnValue(null)
    vi.stubGlobal('navigator', {})

    expect(offered()).toEqual([])

    vi.mocked(saffronInBrowser).mockReturnValue(saffron as unknown as SaffronProvider)

    expect(offered()).toEqual(['saffron'])

    vi.stubGlobal('navigator', { hid: {} })

    expect(offered()).toEqual(['saffron', 'ledger'])

    vi.mocked(saffronInBrowser).mockReturnValue(null)

    expect(offered()).toEqual(['ledger'])
  })

  it('leads with a preferred signer, and leaves the rest for the menu', () => {
    const shown = (signing: boolean) => {
      const { lead, rest } = signerChoices(signing)

      return { lead: lead?.id ?? null, rest: rest.map(({ id }) => id) }
    }

    vi.mocked(saffronInBrowser).mockReturnValue(saffron as unknown as SaffronProvider)
    vi.stubGlobal('navigator', { hid: {} })

    expect(shown(true)).toEqual({ lead: 'saffron', rest: ['ledger'] })
    // A ready proposal, or one a visitor reads, has nothing to sign.
    expect(shown(false)).toEqual({ lead: null, rest: [] })

    vi.mocked(saffronInBrowser).mockReturnValue(null)

    expect(shown(true)).toEqual({ lead: 'ledger', rest: [] })

    vi.stubGlobal('navigator', {})

    expect(shown(true)).toEqual({ lead: null, rest: [] })
  })
})

describe('signing in with a signer', () => {
  it("posts the signer's answer to a fresh text, and keeps its list key, fingerprint and wallets", async () => {
    const named = [{ saffronWalletId: 'vault', name: 'Vault', secret: null, backup: null }]
    const signIn = vi.fn(async (_text: string) => ({
      account: 'saffron-account',
      signature: 'signed',
      listKey: 'list-key',
      fingerprint: '73c5da0a',
      saffronWallets: named,
    }))

    vi.stubGlobal('location', { origin: 'http://127.0.0.1:5174' })
    vi.mocked(postSignIn).mockResolvedValue({ session: 'S'.repeat(43), expiresAt: 1 })

    await signInWith({ ...saffronSigner, signIn })

    const [text] = signIn.mock.calls[0] ?? []

    expect(text).toContain('http://127.0.0.1:5174')
    expect(postSignIn).toHaveBeenCalledWith('saffron-account', text, 'signed')
    expect(currentSession.value).toEqual({
      account: 'saffron-account',
      session: 'S'.repeat(43),
      expiresAt: 1,
      listKey: 'list-key',
      fingerprint: '73c5da0a',
    })
    expect(saffronWallets.value).toEqual(named)
  })
})
