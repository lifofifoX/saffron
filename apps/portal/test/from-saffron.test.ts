import { memberStatement } from '@saffron/core'
import type { WalletBackup } from '@saffron/miniscript'
import type { ProposalDraftHandoff, SaffronProvider } from '@saffron/provider'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { keepSaffronWallets, saffronWallets } from '../src/account/saffron-wallets'
import {
  endSession,
  signedInSession,
  signInFirstMessage,
  startSession,
} from '../src/account/session'
import { walletList } from '../src/account/wallet-list'
import { newWalletSecret, walletIdOf } from '../src/events/wallet-keys'
import { requireSaffron } from '../src/saffron'
import { openForPayment, setUpFromSaffron } from '../src/setup/from-saffron'
import { type OpenedBackup, openWithKey } from '../src/setup/open-backup'
import { restoreWallet } from '../src/setup/restore'
import { addToSaffron, savedToSaffronMessage } from '../src/setup/to-saffron'
import {
  clearProposalDraft,
  pendingDraftHandoffFor,
  proposalDraftFor,
  rememberDraftHandoff,
} from '../src/spend/handoff-draft'
import { saffronSession } from './session-fixture'

vi.mock('../src/account/account-api', () => ({}))
vi.mock('../src/saffron', () => ({ requireSaffron: vi.fn() }))
vi.mock('../src/setup/open-backup', () => ({ openWithKey: vi.fn() }))
vi.mock('../src/setup/restore', () => ({ restoreWallet: vi.fn() }))

const secret = newWalletSecret()
const backup: WalletBackup = {
  name: 'Vault',
  network: 'regtest',
  descriptor: 'wsh(multi(2,[00000000/48h/1h/0h/2h]tpubA/<0;1>/*,tpubB/<0;1>/*))#abcdefgh',
  keyNames: ['Mine', 'Theirs'],
  createdAtHeight: 100,
}
const opened = { backup, extendedKey: 'tpubA' } as OpenedBackup
const saffron = {
  setUpMiniscriptWallet: vi.fn(async () => ({ handoff: 'handoff' })),
  openMiniscriptWallet: vi.fn(async () => ({
    wallet: 'backup',
    key: 'key',
    walletId: 'vault',
  })),
  proveMiniscriptHandoff: vi.fn(async () => ({ signature: 'sig' })),
  keepMiniscriptInviteLink: vi.fn(async () => ({ name: 'Vault' })),
  addMiniscriptWallet: vi.fn(async () => ({ name: 'Vault', added: true, backedUp: false })),
}

beforeEach(() => {
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5174' })
  vi.mocked(requireSaffron).mockReturnValue(saffron as unknown as SaffronProvider)
  vi.mocked(openWithKey).mockReturnValue(opened)
  vi.mocked(restoreWallet).mockClear().mockResolvedValue(secret)
  startSession(saffronSession)
  keepSaffronWallets(saffronSession.account, [
    { saffronWalletId: 'vault', name: 'Vault', secret: null, backup: null },
  ])
  walletList.value = []
  clearProposalDraft(walletIdOf(secret))
})

describe("setting up Saffron's wallet", () => {
  it('sets it up under a new secret, and Saffron and this browser keep its invite link', async () => {
    expect(await setUpFromSaffron('vault')).toBe(secret)
    expect(saffron.setUpMiniscriptWallet).toHaveBeenCalledWith({ walletId: 'vault' })
    expect(saffron.openMiniscriptWallet).toHaveBeenCalledWith({ handoff: 'handoff' })
    expect(openWithKey).toHaveBeenCalledWith('backup', 'key')
    expect(saffron.keepMiniscriptInviteLink).toHaveBeenCalledWith({
      handoff: 'handoff',
      inviteLink: `http://127.0.0.1:5174/#${secret}`,
    })
    expect(restoreWallet).toHaveBeenCalledWith(
      opened,
      signedInSession(),
      undefined,
      expect.any(Function),
    )
    expect(saffronWallets.value).toEqual([
      { saffronWalletId: 'vault', name: 'Vault', secret, backup },
    ])

    // The prove callback hands the member statement to Saffron with the same handoff.
    const prove = vi.mocked(restoreWallet).mock.calls[0]?.[3]
    const statement = {
      portal: 'http://127.0.0.1:5174',
      walletId: walletIdOf(secret),
      author: 'A'.repeat(22),
      slot: 0,
    }

    expect(await prove?.(statement)).toBe('sig')
    expect(saffron.proveMiniscriptHandoff).toHaveBeenCalledWith({
      handoff: 'handoff',
      statement: memberStatement(statement),
    })
  })

  it('still sets up the wallet when an older Saffron has no proveMiniscriptHandoff', async () => {
    const { proveMiniscriptHandoff: _unused, ...olderSaffron } = saffron

    vi.mocked(requireSaffron).mockReturnValue(olderSaffron as unknown as SaffronProvider)

    expect(await setUpFromSaffron('vault')).toBe(secret)
    expect(restoreWallet).toHaveBeenCalledWith(opened, signedInSession(), undefined, undefined)
  })

  it('refuses a handoff proof if the account signed out while Saffron answered', async () => {
    let answer = () => {}

    saffron.proveMiniscriptHandoff.mockImplementationOnce(
      () => new Promise((resolve) => (answer = () => resolve({ signature: 'sig' }))),
    )
    vi.mocked(restoreWallet).mockImplementationOnce(async (_opened, _session, _secret, prove) => {
      await prove?.({
        portal: 'http://127.0.0.1:5174',
        walletId: walletIdOf(secret),
        author: 'A'.repeat(22),
        slot: 0,
      })

      return secret
    })

    const settingUp = setUpFromSaffron('vault')

    await vi.waitFor(() => expect(saffron.proveMiniscriptHandoff).toHaveBeenCalled())
    endSession(saffronSession)
    answer()

    await expect(settingUp).rejects.toThrow(signInFirstMessage)
  })

  it("opens the wallet as the account's list already has it, as after restoring Saffron", async () => {
    const listed = newWalletSecret()

    walletList.value = [
      { secret: listed, name: 'Vault', myKeys: [], backup: { ...backup, name: 'Old name' } },
    ]

    expect(await setUpFromSaffron('vault')).toBe(listed)
    expect(restoreWallet).not.toHaveBeenCalled()
    expect(saffron.keepMiniscriptInviteLink).toHaveBeenLastCalledWith({
      handoff: 'handoff',
      inviteLink: `http://127.0.0.1:5174/#${listed}`,
    })
    expect(saffronWallets.value).toEqual([
      { saffronWalletId: 'vault', name: 'Vault', secret: listed, backup },
    ])
  })

  it('sets a wallet up under a new secret when the list has it on another network', async () => {
    walletList.value = [
      {
        secret: newWalletSecret(),
        name: 'Vault',
        myKeys: [],
        backup: { ...backup, network: 'mainnet' },
      },
    ]

    expect(await setUpFromSaffron('vault')).toBe(secret)
    expect(restoreWallet).toHaveBeenCalledWith(
      opened,
      signedInSession(),
      undefined,
      expect.any(Function),
    )
  })

  it('sets the wallet up again under the secret of the invite link Saffron kept', async () => {
    const empty = newWalletSecret()

    vi.mocked(restoreWallet).mockResolvedValue(empty)

    expect(await setUpFromSaffron('vault', empty)).toBe(empty)
    expect(restoreWallet).toHaveBeenCalledWith(
      opened,
      signedInSession(),
      empty,
      expect.any(Function),
    )
  })

  it("opens the list's wallet rather than set it up again under Saffron's empty secret", async () => {
    const listed = newWalletSecret()

    walletList.value = [{ secret: listed, name: 'Vault', myKeys: [], backup }]

    expect(await setUpFromSaffron('vault', newWalletSecret())).toBe(listed)
    expect(restoreWallet).not.toHaveBeenCalled()
  })

  // Send opened the empty link with a payment, and the wallet shows at the link the list has.
  it("takes the payment Send handed to Saffron's empty link to the link the wallet opens at", async () => {
    const listed = newWalletSecret()
    const empty = newWalletSecret()

    walletList.value = [{ secret: listed, name: 'Vault', myKeys: [], backup }]
    rememberDraftHandoff(walletIdOf(empty), 'draft-handoff')

    expect(await setUpFromSaffron('vault', empty)).toBe(listed)
    expect(pendingDraftHandoffFor(walletIdOf(empty))).toBeNull()
    expect(pendingDraftHandoffFor(walletIdOf(listed))).toBe('draft-handoff')
  })

  // The approval waits on the user, and the tab may be another account's by the time it lands.
  it('sets up nothing for whoever signed in while the first account approved in Saffron', async () => {
    let approve = () => {}

    saffron.openMiniscriptWallet.mockClear()
    saffron.setUpMiniscriptWallet.mockImplementationOnce(
      () => new Promise((resolve) => (approve = () => resolve({ handoff: 'handoff' }))),
    )

    const settingUp = setUpFromSaffron('vault')

    await vi.waitFor(() => expect(saffron.setUpMiniscriptWallet).toHaveBeenCalled())
    endSession(saffronSession)
    startSession({ ...saffronSession, session: 'N'.repeat(43) })
    approve()

    await expect(settingUp).rejects.toThrow(signInFirstMessage)
    expect(saffron.openMiniscriptWallet).not.toHaveBeenCalled()
    expect(restoreWallet).not.toHaveBeenCalled()
  })
})

describe("opening Saffron's wallet with a payment drafted in Send", () => {
  const draft: ProposalDraftHandoff = {
    kind: 'bitcoin',
    recipient: 'bcrt1qrecipient',
    amount: '0.5',
    sendMax: false,
    pathIndex: 0,
    fee: 'normal',
    lockedOutpoints: [],
  }
  const withDraft = async () => ({ wallet: 'backup', key: 'key', walletId: 'vault', draft })

  const pageOpen = () => false

  it('keeps the draft for the proposal form', async () => {
    saffron.openMiniscriptWallet.mockImplementationOnce(withDraft)

    expect(await openForPayment('handoff', pageOpen)).toEqual({ secret, hasDraft: true })
    expect(proposalDraftFor(walletIdOf(secret))).toEqual(draft)
  })

  it('opens the wallet on no form when Saffron hands over no payment', async () => {
    expect(await openForPayment('handoff', pageOpen)).toEqual({ secret, hasDraft: false })
    expect(proposalDraftFor(walletIdOf(secret))).toBeNull()
  })

  // The member went elsewhere while the wallet was set up: it is there, but the payment fills no
  // form they open later, and nothing takes them back to one.
  it('keeps no draft once the page that asked for the wallet was left', async () => {
    let left = false

    saffron.keepMiniscriptInviteLink.mockClear()
    saffron.openMiniscriptWallet.mockImplementationOnce(async () => {
      left = true

      return withDraft()
    })

    expect(await openForPayment('handoff', () => left)).toBeNull()
    expect(proposalDraftFor(walletIdOf(secret))).toBeNull()
    expect(saffron.keepMiniscriptInviteLink).toHaveBeenCalled()
  })

  // The list took wallet A from what a link held, and Saffron keeps that link for wallet B, which
  // its page shows: A's payment would be worked out against B's coins.
  it('reuses no link the list has the wallet under once Saffron keeps that link for another', async () => {
    const listed = newWalletSecret()
    const other = { ...backup, descriptor: backup.descriptor.replace('tpubB', 'tpubC') }

    walletList.value = [{ secret: listed, name: 'Vault', myKeys: [], backup }]
    keepSaffronWallets(saffronSession.account, [
      { saffronWalletId: 'vault', name: 'Vault', secret: null, backup: null },
      { saffronWalletId: 'other', name: 'Other', secret: listed, backup: other },
    ])
    saffron.openMiniscriptWallet.mockImplementationOnce(withDraft)

    expect(await openForPayment('handoff', pageOpen)).toEqual({ secret, hasDraft: true })
    expect(restoreWallet).toHaveBeenCalledWith(
      opened,
      signedInSession(),
      undefined,
      expect.any(Function),
    )
    expect(proposalDraftFor(walletIdOf(listed))).toBeNull()
    expect(proposalDraftFor(walletIdOf(secret))).toEqual(draft)
  })

  // The list is the next account's by the time the wallet would be set up and remembered in it.
  it('sets up no wallet for an account that signed out while Saffron answered', async () => {
    let answer = () => {}

    saffron.keepMiniscriptInviteLink.mockClear()
    saffron.openMiniscriptWallet.mockImplementationOnce(
      () => new Promise((resolve) => (answer = () => resolve(withDraft()))),
    )

    const opening = openForPayment('handoff', pageOpen)

    await vi.waitFor(() => expect(saffron.openMiniscriptWallet).toHaveBeenCalled())
    endSession(saffronSession)
    startSession({ ...saffronSession, session: 'N'.repeat(43) })
    answer()

    await expect(opening).rejects.toThrow(signInFirstMessage)
    expect(restoreWallet).not.toHaveBeenCalled()
    expect(saffron.keepMiniscriptInviteLink).not.toHaveBeenCalled()
  })

  // The next account in this tab may be a member of the same wallet, and would see the payment.
  it('keeps no draft, and opens no wallet, for an account that signed out meanwhile', async () => {
    let kept = () => {}

    endSession(saffronSession)
    startSession(saffronSession)
    saffron.openMiniscriptWallet.mockImplementationOnce(withDraft)
    saffron.keepMiniscriptInviteLink.mockImplementationOnce(
      () => new Promise((resolve) => (kept = () => resolve({ name: 'Vault' }))),
    )

    const opening = openForPayment('handoff', pageOpen)

    await vi.waitFor(() => expect(saffron.keepMiniscriptInviteLink).toHaveBeenCalled())
    endSession(saffronSession)
    kept()

    await expect(opening).rejects.toThrow(signInFirstMessage)
    expect(proposalDraftFor(walletIdOf(secret))).toBeNull()
  })
})

describe('adding a wallet to Saffron', () => {
  it("hands Saffron the wallet's backup file and its invite link here", async () => {
    expect(await addToSaffron('regtest', 'backup text', secret)).toEqual({
      name: 'Vault',
      added: true,
      backedUp: false,
    })
    expect(saffron.addMiniscriptWallet).toHaveBeenCalledWith({
      network: 'regtest',
      wallet: 'backup text',
      inviteLink: `http://127.0.0.1:5174/#${secret}`,
    })
  })

  it('says the wallet still needs its backup in Saffron until Saffron counts it saved', () => {
    const saved = { name: 'Vault', added: true, backedUp: true }

    expect(savedToSaffronMessage(saved)).toBe('Saved Vault to Saffron.')
    expect(savedToSaffronMessage({ ...saved, backedUp: false })).toBe(
      'Saved Vault to Saffron. Back it up there to see its addresses.',
    )
    expect(savedToSaffronMessage({ ...saved, added: false })).toBe(
      'Saffron opens this page from Vault now.',
    )
    expect(savedToSaffronMessage({ name: 'Vault', added: false, backedUp: false })).toBe(
      'Saffron opens this page from Vault now. Back it up there to see its addresses.',
    )
  })

  // Receive already works for a wallet such a Saffron had, and a reminder would say it doesn't.
  it("reminds of no backup for a wallet an older Saffron already had, which doesn't say", () => {
    expect(savedToSaffronMessage({ name: 'Vault', added: false })).toBe(
      'Saffron opens this page from Vault now.',
    )
    expect(savedToSaffronMessage({ name: 'Vault', added: true })).toBe(
      'Saved Vault to Saffron. Back it up there to see its addresses.',
    )
  })
})
