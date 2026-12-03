import { argon2id } from 'hash-wasm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createVault,
  isVaultRecord,
  type KdfParameters,
  TamperedVaultError,
  unlockWithPassword,
  type VaultRecord,
} from '../src'
import { fastKdf, password, requirePassword } from './fixtures'

vi.mock('hash-wasm', async (importOriginal) => {
  const original = await importOriginal<typeof import('hash-wasm')>()

  return { ...original, argon2id: vi.fn(original.argon2id) }
})

function withKdf(record: VaultRecord, change: Record<string, unknown>): VaultRecord {
  const envelope = requirePassword(record)
  const kdf = { ...envelope.kdf, ...change } as KdfParameters

  return { ...record, password: { ...envelope, kdf } }
}

describe('stored KDF bounds', () => {
  let record: VaultRecord

  beforeAll(async () => {
    record = (await createVault({ password, kdf: fastKdf })).record
  })

  beforeEach(() => {
    vi.mocked(argon2id).mockClear()
  })

  it('runs the KDF for in-bounds parameters', async () => {
    await unlockWithPassword(record, password)

    expect(argon2id).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['memory above the maximum', { memoryKibibytes: 262145 }],
    ['memory below the minimum', { memoryKibibytes: 4096 }],
    ['zero iterations', { iterations: 0 }],
    ['too many iterations', { iterations: 17 }],
    ['fractional iterations', { iterations: 1.5 }],
    ['too much parallelism', { parallelism: 5 }],
    ['another algorithm', { algorithm: 'argon2i' }],
    ['a short salt', { salt: btoa('12345678') }],
    ['a salt that is not base64', { salt: '!!!!' }],
    ['a numeric memory string', { memoryKibibytes: '65536' }],
  ])('rejects %s before running the KDF', async (_description, change) => {
    const tampered = withKdf(record, change)

    expect(isVaultRecord(tampered)).toBe(false)
    await expect(unlockWithPassword(tampered, password)).rejects.toBeInstanceOf(TamperedVaultError)
    expect(argon2id).not.toHaveBeenCalled()
  })
})
