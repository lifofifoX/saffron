import { beforeAll, describe, expect, it } from 'vitest'
import {
  addPasskey,
  createVault,
  isVaultRecord,
  removePassword,
  TamperedVaultError,
  unlockWithPasskey,
  type VaultRecord,
} from '../src'
import {
  fastKdf,
  password,
  randomCredentialId,
  randomPrfOutput,
  randomPrfSalt,
  requirePassword,
} from './fixtures'

type Mutation = (record: VaultRecord) => unknown

describe('isVaultRecord', () => {
  let record: VaultRecord

  beforeAll(async () => {
    const vault = await createVault({ password, kdf: fastKdf })

    record = await addPasskey(vault.record, vault.dataKey, {
      credentialId: randomCredentialId(),
      prfSalt: randomPrfSalt(),
      prfOutput: randomPrfOutput(),
      label: 'YubiKey',
    })
  })

  function withPasskey(change: Record<string, unknown>): Mutation {
    return (base) => ({
      ...base,
      passkeys: base.passkeys.map((passkey) => ({ ...passkey, ...change })),
    })
  }

  function withWrappedDataKey(change: Record<string, unknown>): Mutation {
    return (base) => {
      const envelope = requirePassword(base)

      return {
        ...base,
        password: { ...envelope, wrappedDataKey: { ...envelope.wrappedDataKey, ...change } },
      }
    }
  }

  it('accepts records created by the vault, including after a JSON round trip', async () => {
    const passkeyOnly = await createVault({})

    expect(isVaultRecord(record)).toBe(true)
    expect(isVaultRecord(JSON.parse(JSON.stringify(record)))).toBe(true)
    expect(isVaultRecord(passkeyOnly.record)).toBe(true)
  })

  it.each<[string, Mutation]>([
    ['null', () => null],
    ['an array', () => []],
    ['a string', () => 'saffron-vault'],
    ['another format', (base) => ({ ...base, format: 'other-vault' })],
    ['another version', (base) => ({ ...base, version: 2 })],
    ['an uppercase vault ID', (base) => ({ ...base, vaultId: base.vaultId.toUpperCase() })],
    ['a short vault ID', (base) => ({ ...base, vaultId: 'abcd' })],
    ['a missing password field', ({ password: _password, ...rest }) => rest],
    [
      'a password envelope without KDF',
      (base) => ({ ...base, password: { wrappedDataKey: requirePassword(base).wrappedDataKey } }),
    ],
    ['passkeys that are not an array', (base) => ({ ...base, passkeys: {} })],
    ['a 16 byte wrapped key', withWrappedDataKey({ ciphertext: btoa('x'.repeat(32)) })],
    ['an 8 byte nonce', withWrappedDataKey({ nonce: btoa('12345678') })],
    ['an unpadded PRF salt', withPasskey({ prfSalt: randomPrfSalt().replace(/=$/, '') })],
    ['a numeric ciphertext', withWrappedDataKey({ ciphertext: 42 })],
    ['a credential ID that is not base64url', withPasskey({ credentialId: 'a+b/c=' })],
    ['an empty credential ID', withPasskey({ credentialId: '' })],
    ['a 16 byte PRF salt', withPasskey({ prfSalt: btoa('0123456789abcdef') })],
    ['a numeric label', withPasskey({ label: 7 })],
    ['a negative timestamp', withPasskey({ createdAt: -1 })],
    ['a string timestamp', withPasskey({ createdAt: '2026-10-30' })],
    [
      'duplicate credential IDs',
      (base) => ({ ...base, passkeys: [...base.passkeys, ...base.passkeys] }),
    ],
  ])('rejects %s', (_description, mutate) => {
    expect(isVaultRecord(mutate(record))).toBe(false)
  })

  it('makes operations on a malformed record throw TamperedVaultError', async () => {
    const [passkey] = record.passkeys
    const malformed = { ...record, version: 2 } as unknown as VaultRecord

    expect(() => removePassword(malformed)).toThrow(TamperedVaultError)
    await expect(
      unlockWithPasskey(malformed, passkey?.credentialId ?? '', randomPrfOutput()),
    ).rejects.toBeInstanceOf(TamperedVaultError)
  })
})
