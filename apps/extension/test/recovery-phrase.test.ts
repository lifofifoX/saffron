import { addPasskey as addPasskeyEnvelope, prfSaltLength, type VaultRecord } from '@saffron/vault'
import { base64 } from '@scure/base'
import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { recoveryPhrase } from '../src/background/services/recovery-phrase'
import {
  addPasskey,
  createVault,
  createVaultWithPasskey,
  LockedError,
  loadVaultRecord,
  lock,
  otherKeyMessage,
} from '../src/background/services/session'
import { addMnemonicWallet, addPrivateKeyWallet } from '../src/background/services/wallets'
import { writeStorage } from '../src/background/storage/extension-storage'
import { localKeys } from '../src/shared/storage-keys'

const password = 'correct horse battery'
const mnemonic =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

describe("a seed wallet's recovery phrase", () => {
  beforeEach(async () => {
    await lock()
    fakeBrowser.reset()
  })

  it('shows only to the password given again, even while unlocked', async () => {
    await createVault(password)

    const wallet = await addMnemonicWallet({ name: '', mnemonic, passphrase: '' })

    await expect(recoveryPhrase(wallet.id, { password: 'wrong password!' })).rejects.toThrow(
      'Incorrect password',
    )
    expect(await recoveryPhrase(wallet.id, { password })).toEqual({
      mnemonic,
      hasPassphrase: false,
    })
  })

  it('shows to a passkey of the vault', async () => {
    const prfOutput = base64.encode(new Uint8Array(32).fill(7))

    await createVaultWithPasskey({
      credentialId: 'laptop',
      prfSalt: base64.encode(new Uint8Array(prfSaltLength)),
      prfOutput,
      label: 'Laptop',
    })

    const wallet = await addMnemonicWallet({ name: '', mnemonic, passphrase: '' })
    const otherOutput = base64.encode(new Uint8Array(32).fill(8))

    await expect(
      recoveryPhrase(wallet.id, { credentialId: 'laptop', prfOutput: otherOutput }),
    ).rejects.toThrow()
    expect((await recoveryPhrase(wallet.id, { credentialId: 'laptop', prfOutput })).mnemonic).toBe(
      mnemonic,
    )
  })

  // Whoever can write the stored record can add an envelope that opens with a passkey of their own.
  it("refuses an unlock method that opens another key than the session's", async () => {
    await createVault(password)

    const wallet = await addMnemonicWallet({ name: '', mnemonic, passphrase: '' })
    const record = await loadVaultRecord()
    const planted = {
      credentialId: 'planted',
      prfSalt: base64.encode(new Uint8Array(prfSaltLength)),
      prfOutput: new Uint8Array(32).fill(9),
      label: 'Planted',
    }

    await writeStorage(
      'local',
      localKeys.vault,
      await addPasskeyEnvelope(record as VaultRecord, new Uint8Array(32).fill(1), planted),
    )

    const proof = { credentialId: 'planted', prfOutput: base64.encode(planted.prfOutput) }

    await expect(recoveryPhrase(wallet.id, proof)).rejects.toThrow(otherKeyMessage)
    await expect(
      addPasskey(
        {
          credentialId: 'theirs',
          prfSalt: planted.prfSalt,
          prfOutput: proof.prfOutput,
          label: 'Theirs',
        },
        proof,
      ),
    ).rejects.toThrow(otherKeyMessage)
    expect((await recoveryPhrase(wallet.id, { password })).mnemonic).toBe(mnemonic)
  })

  it('says a passphrase is needed too, has none for a private key, and needs an unlock', async () => {
    await createVault(password)

    const withPassphrase = await addMnemonicWallet({ name: '', mnemonic, passphrase: 'extra' })
    const keyWallet = await addPrivateKeyWallet({
      name: 'Imported',
      privateKey: '0000000000000000000000000000000000000000000000000000000000000001',
      scriptType: 'p2wpkh',
    })

    expect((await recoveryPhrase(withPassphrase.id, { password })).hasPassphrase).toBe(true)
    await expect(recoveryPhrase(keyWallet.id, { password })).rejects.toThrow(
      'Only a seed wallet has a recovery phrase',
    )

    await lock()

    await expect(recoveryPhrase(withPassphrase.id, { password })).rejects.toThrow(LockedError)
  })
})
