import { describe, expect, it } from 'vitest'
import {
  addPasskey,
  createVault,
  InvalidPasskeyError,
  LastUnlockMethodError,
  removePasskey,
  removePassword,
  unlockWithPasskey,
  unlockWithPassword,
  type VaultRecord,
} from '../src'
import { fastKdf, password, randomCredentialId, randomPrfOutput, randomPrfSalt } from './fixtures'

async function enroll(record: VaultRecord, dataKey: Uint8Array) {
  const passkey = {
    credentialId: randomCredentialId(),
    prfSalt: randomPrfSalt(),
    prfOutput: randomPrfOutput(),
    label: 'Touch ID',
  }

  return { passkey, record: await addPasskey(record, dataKey, passkey) }
}

describe('passkey unlock', () => {
  it('adds a passkey and unlocks with its PRF output', async () => {
    const vault = await createVault({ password, kdf: fastKdf })
    const { passkey, record } = await enroll(vault.record, vault.dataKey)
    const [envelope] = record.passkeys

    expect(envelope).toMatchObject({
      credentialId: passkey.credentialId,
      prfSalt: passkey.prfSalt,
      label: 'Touch ID',
    })
    expect(envelope?.createdAt).toBeLessThanOrEqual(Date.now())
    expect(await unlockWithPasskey(record, passkey.credentialId, passkey.prfOutput)).toEqual(
      vault.dataKey,
    )
    expect(await unlockWithPassword(record, password)).toEqual(vault.dataKey)
  })

  it('unlocks a passkey-only vault', async () => {
    const vault = await createVault({})
    const { passkey, record } = await enroll(vault.record, vault.dataKey)

    expect(record.password).toBeNull()
    expect(await unlockWithPasskey(record, passkey.credentialId, passkey.prfOutput)).toEqual(
      vault.dataKey,
    )
  })

  it('keeps several passkeys independent', async () => {
    const vault = await createVault({})
    const first = await enroll(vault.record, vault.dataKey)
    const second = await enroll(first.record, vault.dataKey)
    const { credentialId } = second.passkey

    expect(second.record.passkeys).toHaveLength(2)
    expect(await unlockWithPasskey(second.record, credentialId, second.passkey.prfOutput)).toEqual(
      vault.dataKey,
    )
    await expect(
      unlockWithPasskey(second.record, credentialId, first.passkey.prfOutput),
    ).rejects.toBeInstanceOf(InvalidPasskeyError)
  })

  it('rejects a wrong PRF output', async () => {
    const vault = await createVault({})
    const { passkey, record } = await enroll(vault.record, vault.dataKey)

    await expect(
      unlockWithPasskey(record, passkey.credentialId, randomPrfOutput()),
    ).rejects.toBeInstanceOf(InvalidPasskeyError)
    await expect(
      unlockWithPasskey(record, passkey.credentialId, new Uint8Array(0)),
    ).rejects.toBeInstanceOf(InvalidPasskeyError)
  })

  it('rejects an unknown credential', async () => {
    const vault = await createVault({})
    const { passkey, record } = await enroll(vault.record, vault.dataKey)

    await expect(
      unlockWithPasskey(record, randomCredentialId(), passkey.prfOutput),
    ).rejects.toBeInstanceOf(InvalidPasskeyError)
  })

  it('rejects an envelope relabelled with another credential ID', async () => {
    const vault = await createVault({})
    const { passkey, record } = await enroll(vault.record, vault.dataKey)
    const otherCredentialId = randomCredentialId()
    const relabelled = {
      ...record,
      passkeys: record.passkeys.map((envelope) => ({
        ...envelope,
        credentialId: otherCredentialId,
      })),
    }

    await expect(
      unlockWithPasskey(relabelled, otherCredentialId, passkey.prfOutput),
    ).rejects.toBeInstanceOf(InvalidPasskeyError)
  })

  it('rejects enrolling the same credential twice', async () => {
    const vault = await createVault({})
    const { passkey, record } = await enroll(vault.record, vault.dataKey)

    await expect(addPasskey(record, vault.dataKey, passkey)).rejects.toThrow('already enrolled')
  })

  it('rejects malformed enrollment input', async () => {
    const { record, dataKey } = await createVault({})
    const passkey = {
      credentialId: randomCredentialId(),
      prfSalt: randomPrfSalt(),
      prfOutput: randomPrfOutput(),
      label: 'Security key',
    }

    await expect(addPasskey(record, dataKey, { ...passkey, credentialId: 'a+b/' })).rejects.toThrow(
      'base64url',
    )
    await expect(
      addPasskey(record, dataKey, { ...passkey, prfSalt: btoa('short') }),
    ).rejects.toThrow('PRF salt')
    await expect(
      addPasskey(record, dataKey, { ...passkey, prfOutput: new Uint8Array(16) }),
    ).rejects.toThrow('PRF output')
    await expect(addPasskey(record, new Uint8Array(16), passkey)).rejects.toThrow('Data key')
  })
})

describe('removing unlock methods', () => {
  it('refuses to remove the last passkey of a passkey-only vault', async () => {
    const vault = await createVault({})
    const { passkey, record } = await enroll(vault.record, vault.dataKey)

    expect(() => removePasskey(record, passkey.credentialId)).toThrow(LastUnlockMethodError)
  })

  it('removes a passkey while the password remains', async () => {
    const vault = await createVault({ password, kdf: fastKdf })
    const { passkey, record } = await enroll(vault.record, vault.dataKey)
    const updated = removePasskey(record, passkey.credentialId)

    expect(updated.passkeys).toEqual([])
    await expect(
      unlockWithPasskey(updated, passkey.credentialId, passkey.prfOutput),
    ).rejects.toBeInstanceOf(InvalidPasskeyError)
  })

  it('rejects removing a passkey that is not enrolled', async () => {
    const vault = await createVault({ password, kdf: fastKdf })

    expect(() => removePasskey(vault.record, randomCredentialId())).toThrow(InvalidPasskeyError)
  })

  it('removes the password once a passkey is enrolled', async () => {
    const vault = await createVault({ password, kdf: fastKdf })
    const { passkey, record } = await enroll(vault.record, vault.dataKey)
    const updated = removePassword(record)

    expect(updated.password).toBeNull()
    expect(() => removePasskey(updated, passkey.credentialId)).toThrow(LastUnlockMethodError)
    expect(await unlockWithPasskey(updated, passkey.credentialId, passkey.prfOutput)).toEqual(
      vault.dataKey,
    )
  })
})
