import {
  addressOrNull,
  ordinalsAddress as coreOrdinalsAddress,
  paymentAddress as corePaymentAddress,
  createStandardAccount,
  isLookalike,
  mnemonicToSeed,
  networks,
} from '@saffron/core'
import { bech32m } from '@scure/base'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkAddressBookAddress,
  portalContactWarnings,
  removeContact,
  saveContact,
  unknownContactMessage,
} from '../src/background/services/address-book'
import { appState } from '../src/background/services/app-state'
import { currentReceiveAddresses, newReceiveAddress } from '../src/background/services/receive'
import { prepareInscriptionSend } from '../src/background/services/send'
import { lock, unlock } from '../src/background/services/session'
import { syncActiveWallet } from '../src/background/services/sync'
import {
  addMnemonicWallet,
  addPrivateKeyWallet,
  requireActiveWallet,
  selectWallet,
} from '../src/background/services/wallets'
import { loadWalletState } from '../src/background/state/state-store'
import {
  addressBookFullMessage,
  contactAddressRequiredMessage,
  contactNameRequiredMessage,
  contactNameTooLongMessage,
  duplicateContactAddressMessage,
  localContactMessage,
  lookalikeContactCheckMessage,
  maximumAddressBookEntries,
  maximumContactNameLength,
  ownWalletAddressMessage,
} from '../src/shared/address-book'
import { externalAddress, type FakeChain } from './fake-chain'
import {
  asMainnetBuild,
  ordinalsAddress,
  paymentAddress,
  restartBrowser,
  startWallet,
  vaultPassword,
} from './service-setup'

const secondMnemonic = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong'
const privateKeyHex = '0000000000000000000000000000000000000000000000000000000000000007'
const externalSeed = new Uint8Array(64).fill(0x42)
const regtestExternalAccount = createStandardAccount(externalSeed, networks.regtest)
const mainnetExternalAccount = createStandardAccount(externalSeed, networks.mainnet)

function regtestTaproot(index: number): string {
  return coreOrdinalsAddress(regtestExternalAccount, index).address
}

function mainnetSegwit(): string {
  return corePaymentAddress(mainnetExternalAccount, 'receive', 0).address
}

function taprootLookalikeOf(address: string): string {
  const { prefix, words } = bech32m.decode(address as `${string}1${string}`)
  const key = bech32m.fromWords(words.slice(1))

  for (let attempt = 0; attempt < 2 ** 24; attempt += 1) {
    const changed = Uint8Array.from(key)

    changed.set([attempt & 0xff, (attempt >> 8) & 0xff, attempt >> 16], 10)

    const candidate = bech32m.encode(prefix, [1, ...bech32m.toWords(changed)])

    if (isLookalike(candidate, address) && addressOrNull(candidate, networks.regtest) !== null) {
      return candidate
    }
  }

  throw new Error(`No lookalike of ${address} found`)
}

describe('address book', () => {
  let chain: FakeChain

  beforeEach(async () => {
    chain = await startWallet()
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await lock()
  })

  it('adds, edits and removes dual-lane contacts and persists them encrypted across lock and restart', async () => {
    const bitcoinAddress = externalAddress
    const protectedAddress = regtestTaproot(0x11)

    const saved = await saveContact({
      name: '  Alice  ',
      bitcoinAddress,
      ordinalsAddress: protectedAddress,
    })

    expect(saved.name).toBe('Alice')
    expect(saved.bitcoinAddress).toBe(bitcoinAddress)
    expect(saved.ordinalsAddress).toBe(protectedAddress)
    expect((await appState()).addressBook).toEqual([saved])

    // Editing the same contact keeps its ID and does not trip duplicate checks against itself.
    const edited = await saveContact({
      id: saved.id,
      name: 'Alice (vault)',
      bitcoinAddress,
      ordinalsAddress: null,
    })

    expect(edited.id).toBe(saved.id)
    expect(edited.name).toBe('Alice (vault)')
    expect(edited.ordinalsAddress).toBeNull()

    // Locking clears the address book from appState; restarting and unlocking restores it.
    await restartBrowser()
    expect((await appState()).addressBook).toEqual([])

    await unlock(vaultPassword)
    expect((await appState()).addressBook).toEqual([edited])

    await removeContact(edited.id)
    expect((await appState()).addressBook).toEqual([])
    await expect(removeContact(edited.id)).rejects.toThrow(unknownContactMessage)
    await expect(
      saveContact({
        id: edited.id,
        name: 'Ghost',
        bitcoinAddress,
        ordinalsAddress: null,
      }),
    ).rejects.toThrow(unknownContactMessage)
  })

  it('refuses invalid contact names, missing or malformed addresses, and entries beyond the limit', async () => {
    await expect(
      saveContact({ name: '   ', bitcoinAddress: externalAddress, ordinalsAddress: null }),
    ).rejects.toThrow(contactNameRequiredMessage)

    await expect(
      saveContact({
        name: 'a'.repeat(maximumContactNameLength + 1),
        bitcoinAddress: externalAddress,
        ordinalsAddress: null,
      }),
    ).rejects.toThrow(contactNameTooLongMessage)

    await expect(
      saveContact({
        name: 'Alice\u061cBob',
        bitcoinAddress: externalAddress,
        ordinalsAddress: null,
      }),
    ).rejects.toThrow('control characters')

    await expect(
      saveContact({ name: 'Alice', bitcoinAddress: null, ordinalsAddress: null }),
    ).rejects.toThrow(contactAddressRequiredMessage)

    await expect(
      saveContact({ name: 'Alice', bitcoinAddress: 'not-an-address', ordinalsAddress: null }),
    ).rejects.toThrow()

    // Mainnet address refused in a regtest build.
    await expect(
      saveContact({ name: 'Alice', bitcoinAddress: mainnetSegwit(), ordinalsAddress: null }),
    ).rejects.toThrow()

    // Cap at maximumAddressBookEntries contacts.
    for (let index = 0; index < maximumAddressBookEntries; index += 1) {
      await saveContact({
        name: `Contact ${index}`,
        bitcoinAddress: null,
        ordinalsAddress: regtestTaproot(index + 10),
      })
    }

    await expect(
      saveContact({ name: 'One too many', bitcoinAddress: externalAddress, ordinalsAddress: null }),
    ).rejects.toThrow(addressBookFullMessage)
  })

  it('refuses addresses belonging to the active wallet or any other Saffron wallet', async () => {
    const first = await requireActiveWallet()
    const ownPayment = await paymentAddress('receive', 0)
    const ownOrdinals = await ordinalsAddress(0)
    const second = await addMnemonicWallet({
      name: 'Savings',
      mnemonic: secondMnemonic,
      passphrase: '',
    })
    const secondPayment = await paymentAddress('receive', 2)
    const secondOrdinals = await ordinalsAddress(0)
    const single = await addPrivateKeyWallet({
      name: 'Hot key',
      privateKey: privateKeyHex,
      scriptType: 'p2tr',
    })
    const singleAddr = await ordinalsAddress(0)

    await selectWallet(first.id)

    for (const [address, expectedName] of [
      [ownPayment.toUpperCase(), first.name],
      [ownOrdinals, first.name],
      [secondPayment, second.name],
      [secondOrdinals, second.name],
      [singleAddr, single.name],
    ] as const) {
      expect(await checkAddressBookAddress(address)).toEqual({
        kind: 'own-wallet',
        walletName: expectedName,
      })
      await expect(
        saveContact({ name: 'Self', bitcoinAddress: address, ordinalsAddress: null }),
      ).rejects.toThrow(ownWalletAddressMessage(expectedName))
    }
  })

  it('refuses duplicate addresses across contacts and requires confirmation for lookalikes', async () => {
    const aliceAddr = regtestTaproot(0x22)
    const alice = await saveContact({
      name: 'Alice',
      bitcoinAddress: externalAddress,
      ordinalsAddress: aliceAddr,
    })

    expect(await checkAddressBookAddress(externalAddress.toUpperCase())).toEqual({
      kind: 'duplicate',
      contactName: 'Alice',
    })
    expect(await checkAddressBookAddress(externalAddress, alice.id)).toEqual({ kind: 'ok' })
    await expect(
      saveContact({ name: 'Bob', bitcoinAddress: externalAddress, ordinalsAddress: null }),
    ).rejects.toThrow(duplicateContactAddressMessage('Alice'))

    // Lookalike of Alice's protected address.
    const spoofOfAlice = taprootLookalikeOf(aliceAddr)

    expect(await checkAddressBookAddress(spoofOfAlice)).toEqual({
      kind: 'lookalike',
      similar: aliceAddr,
      similarLabel: 'Alice',
      similarIsOwn: false,
    })
    await expect(
      saveContact({ name: 'Spoof', bitcoinAddress: null, ordinalsAddress: spoofOfAlice }),
    ).rejects.toThrow(lookalikeContactCheckMessage)

    expect(await checkAddressBookAddress(spoofOfAlice, alice.id)).toEqual({
      kind: 'lookalike',
      similar: aliceAddr,
      similarLabel: 'Alice',
      similarIsOwn: false,
    })
    await expect(saveContact({ ...alice, ordinalsAddress: spoofOfAlice })).rejects.toThrow(
      lookalikeContactCheckMessage,
    )

    const confirmed = await saveContact({
      name: 'Verified',
      bitcoinAddress: null,
      ordinalsAddress: spoofOfAlice,
      lookalikeChecked: true,
    })

    expect(confirmed.ordinalsAddress).toBe(spoofOfAlice)

    // The first address remains available to copy after Receive issues a second unpaid one.
    await syncActiveWallet()
    const first = (await currentReceiveAddresses())?.payment
    await newReceiveAddress()
    const spoofOfOwn = 'bcrt1q6rz28mcfaxtmd6v789lpkpzqusdprr9pm9dppk'
    const active = await requireActiveWallet()

    expect(await checkAddressBookAddress(spoofOfOwn)).toEqual({
      kind: 'lookalike',
      similar: first,
      similarLabel: active.name,
      similarIsOwn: true,
    })
    await expect(
      saveContact({ name: 'Own spoof', bitcoinAddress: null, ordinalsAddress: spoofOfOwn }),
    ).rejects.toThrow(lookalikeContactCheckMessage)

    // Blocking errors (own-wallet / duplicate) take precedence over lookalike confirmation.
    await expect(
      saveContact({
        name: 'Mixed',
        bitcoinAddress: spoofOfOwn,
        ordinalsAddress: await ordinalsAddress(0),
        lookalikeChecked: false,
      }),
    ).rejects.toThrow(ownWalletAddressMessage(active.name))
  })

  it('warns about a lookalike until importing the exact contact’s wallet makes the address local', async () => {
    const sender = await requireActiveWallet()
    const imported = createStandardAccount(await mnemonicToSeed(secondMnemonic), networks.regtest)
    const address = corePaymentAddress(imported, 'receive', 0).address
    const similar = 'bcrt1qc74th7kymdhva56n0fhqqzzsn5ujz2wt4ncl4w'
    await saveContact({ name: 'Alice', ordinalsAddress: address, bitcoinAddress: null })
    await saveContact({
      name: 'Carol',
      bitcoinAddress: similar,
      ordinalsAddress: null,
      lookalikeChecked: true,
    })
    const inscriptionId = `${'b'.repeat(64)}i0`
    chain.inscribe(chain.fund(await ordinalsAddress(0), 10_000n), inscriptionId)
    chain.fund(await paymentAddress('receive', 0), 100_000n)
    const payment = {
      recipient: address,
      inscriptionId,
      feeRate: 1,
      pathIndex: null,
      preimages: [],
    }
    const review = await prepareInscriptionSend(payment)
    expect(review.recipientCheck).toEqual({
      kind: 'lookalike',
      similar,
      similarLabel: 'Carol',
      similarIsOwn: false,
    })
    expect(review.needsRecipientCheck).toBe(true)

    await addMnemonicWallet({ name: 'Imported', mnemonic: secondMnemonic, passphrase: '' })
    await selectWallet(sender.id)
    await expect(prepareInscriptionSend(payment)).rejects.toThrow(localContactMessage)
    await expect(
      portalContactWarnings(
        [{ recipient: address, kind: 'inscription' }],
        await loadWalletState(),
        'regtest',
      ),
    ).rejects.toThrow(localContactMessage)
  })

  it('keeps address book entries separate per network', async () => {
    await saveContact({
      name: 'Regtest Alice',
      bitcoinAddress: externalAddress,
      ordinalsAddress: null,
    })
    expect((await appState()).addressBook).toHaveLength(1)

    // Switch to a mainnet build over the same vault: regtest contacts stay hidden on mainnet.
    asMainnetBuild()
    expect((await appState()).addressBook).toEqual([])

    const mainnetSaved = await saveContact({
      name: 'Mainnet Bob',
      bitcoinAddress: mainnetSegwit(),
      ordinalsAddress: null,
    })

    expect((await appState()).addressBook).toEqual([mainnetSaved])

    vi.unstubAllEnvs()
    expect((await appState()).addressBook.map((entry) => entry.name)).toEqual(['Regtest Alice'])
  })
})
