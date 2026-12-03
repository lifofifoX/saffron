import { describe, expect, it } from 'vitest'
import {
  createVault,
  InvalidPasswordError,
  isVaultRecord,
  LastUnlockMethodError,
  removePassword,
  setPassword,
  unlockWithPassword,
  validatePassword,
} from '../src'
import { fastKdf, password, requirePassword } from './fixtures'

describe('password unlock', () => {
  it('round trips the data key through the password envelope', async () => {
    const { record, dataKey } = await createVault({ password, kdf: fastKdf })

    expect(isVaultRecord(record)).toBe(true)
    expect(record.passkeys).toEqual([])
    expect(requirePassword(record).kdf).toMatchObject(fastKdf)
    expect(await unlockWithPassword(record, password)).toEqual(dataKey)
  })

  it('still unlocks after a JSON round trip through storage', async () => {
    const { record, dataKey } = await createVault({ password, kdf: fastKdf })
    const stored = JSON.parse(JSON.stringify(record))

    expect(await unlockWithPassword(stored, password)).toEqual(dataKey)
  })

  it('treats composed and decomposed characters as the same password', async () => {
    const composed = 'café au lait'
    const { record, dataKey } = await createVault({ password: composed, kdf: fastKdf })

    expect(await unlockWithPassword(record, composed.normalize('NFD'))).toEqual(dataKey)
  })

  it('rejects a wrong password', async () => {
    const { record } = await createVault({ password, kdf: fastKdf })

    await expect(unlockWithPassword(record, 'wrong horse battery')).rejects.toBeInstanceOf(
      InvalidPasswordError,
    )
  })

  it('rejects a password envelope moved to another vault', async () => {
    const first = await createVault({ password, kdf: fastKdf })
    const second = await createVault({ password, kdf: fastKdf })
    const moved = { ...second.record, password: first.record.password }

    await expect(unlockWithPassword(moved, password)).rejects.toBeInstanceOf(InvalidPasswordError)
  })

  it('rejects password unlock when the vault has no password', async () => {
    const { record } = await createVault({})

    await expect(unlockWithPassword(record, password)).rejects.toBeInstanceOf(InvalidPasswordError)
  })

  it('replaces the old password with setPassword', async () => {
    const { record, dataKey } = await createVault({ password, kdf: fastKdf })
    const newPassword = 'a much better passphrase'
    const updated = await setPassword(record, dataKey, newPassword, fastKdf)

    expect(requirePassword(updated).kdf.salt).not.toBe(requirePassword(record).kdf.salt)
    expect(await unlockWithPassword(updated, newPassword)).toEqual(dataKey)
    await expect(unlockWithPassword(updated, password)).rejects.toBeInstanceOf(InvalidPasswordError)
  })

  it('refuses to remove the password when it is the last unlock method', async () => {
    const { record } = await createVault({ password, kdf: fastKdf })

    expect(() => removePassword(record)).toThrow(LastUnlockMethodError)
  })

  it('refuses to create a vault with a weak password', async () => {
    await expect(createVault({ password: 'short', kdf: fastKdf })).rejects.toThrow(
      'at least 10 characters',
    )
  })
})

describe('validatePassword', () => {
  it('requires at least 10 characters', () => {
    expect(validatePassword('')).toMatch('at least 10 characters')
    expect(validatePassword('123456789')).toMatch('at least 10 characters')
    expect(validatePassword('1234567890')).toBeNull()
  })

  it('counts characters rather than UTF-16 code units', () => {
    expect(validatePassword('\u{1F511}'.repeat(5))).not.toBeNull()
    expect(validatePassword('\u{1F511}'.repeat(10))).toBeNull()
  })

  it('counts the password the key is derived from, after NFC', () => {
    expect(validatePassword('e\u0301'.repeat(9))).not.toBeNull()
    expect(validatePassword('e\u0301'.repeat(10))).toBeNull()
  })
})
