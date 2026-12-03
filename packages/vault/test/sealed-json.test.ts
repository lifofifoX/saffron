import { beforeAll, describe, expect, it } from 'vitest'
import { createVault, openJson, sealJson, TamperedVaultError, type VaultRecord } from '../src'
import { flipFirstByte } from './fixtures'

const secret = {
  mnemonic: 'abandon abandon about',
  passphrase: '',
  accounts: [0, 1],
  nested: { ok: true },
}

describe('sealed JSON', () => {
  let record: VaultRecord
  let dataKey: Uint8Array

  beforeAll(async () => {
    ;({ record, dataKey } = await createVault({}))
  })

  it('round trips a JSON value', async () => {
    const box = await sealJson(dataKey, record.vaultId, 'key:1', secret)

    expect(await openJson(dataKey, record.vaultId, 'key:1', box)).toEqual(secret)
  })

  it('uses a fresh nonce for every seal', async () => {
    const first = await sealJson(dataKey, record.vaultId, 'key:1', secret)
    const second = await sealJson(dataKey, record.vaultId, 'key:1', secret)

    expect(atob(first.nonce)).toHaveLength(12)
    expect(second.nonce).not.toBe(first.nonce)
    expect(second.ciphertext).not.toBe(first.ciphertext)
  })

  it('rejects tampered ciphertext', async () => {
    const box = await sealJson(dataKey, record.vaultId, 'key:1', secret)
    const tampered = { ...box, ciphertext: flipFirstByte(box.ciphertext) }

    await expect(openJson(dataKey, record.vaultId, 'key:1', tampered)).rejects.toBeInstanceOf(
      TamperedVaultError,
    )
  })

  it('rejects a tampered nonce', async () => {
    const box = await sealJson(dataKey, record.vaultId, 'key:1', secret)
    const tampered = { ...box, nonce: flipFirstByte(box.nonce) }

    await expect(openJson(dataKey, record.vaultId, 'key:1', tampered)).rejects.toBeInstanceOf(
      TamperedVaultError,
    )
  })

  it('rejects a box moved to another vault', async () => {
    const other = await createVault({})
    const box = await sealJson(dataKey, record.vaultId, 'key:1', secret)

    await expect(openJson(dataKey, other.record.vaultId, 'key:1', box)).rejects.toBeInstanceOf(
      TamperedVaultError,
    )
  })

  it('rejects a box moved to another purpose', async () => {
    const box = await sealJson(dataKey, record.vaultId, 'key:1', secret)

    await expect(openJson(dataKey, record.vaultId, 'key:2', box)).rejects.toBeInstanceOf(
      TamperedVaultError,
    )
  })

  it('rejects a box opened with another data key', async () => {
    const other = await createVault({})
    const box = await sealJson(dataKey, record.vaultId, 'key:1', secret)

    await expect(openJson(other.dataKey, record.vaultId, 'key:1', box)).rejects.toBeInstanceOf(
      TamperedVaultError,
    )
  })

  it('rejects a malformed box', async () => {
    const box = await sealJson(dataKey, record.vaultId, 'key:1', secret)
    const malformed = [
      { ...box, nonce: btoa('short') },
      { ...box, ciphertext: '' },
      { ...box, ciphertext: 'not base64!' },
      { nonce: box.nonce },
      null,
    ]

    for (const value of malformed) {
      await expect(
        openJson(dataKey, record.vaultId, 'key:1', value as never),
      ).rejects.toBeInstanceOf(TamperedVaultError)
    }
  })

  it('rejects values that are not JSON serializable and invalid contexts', async () => {
    await expect(sealJson(dataKey, record.vaultId, 'key:1', undefined)).rejects.toThrow('JSON')
    await expect(sealJson(dataKey, 'not-a-vault-id', 'key:1', secret)).rejects.toThrow('Vault ID')
    await expect(sealJson(dataKey, record.vaultId, '', secret)).rejects.toThrow('Purpose')
    await expect(sealJson(new Uint8Array(31), record.vaultId, 'key:1', secret)).rejects.toThrow(
      'Data key',
    )
  })
})
