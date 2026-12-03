import { passwordAdditionalData } from './additional-data'
import { openBytes, sealBytes } from './aes-gcm'
import { calibrateKdf } from './calibration'
import { assertDataKey } from './data-key'
import { InvalidPasswordError, LastUnlockMethodError } from './errors'
import { createKdfParameters, deriveKeyEncryptionKey } from './kdf'
import { assertVaultRecord } from './record'
import type { KdfSettings, PasswordEnvelope, VaultRecord } from './types'

export const minimumPasswordLength = 10

export function validatePassword(password: string): string | null {
  if ([...password.normalize('NFC')].length < minimumPasswordLength) {
    return `Password must be at least ${minimumPasswordLength} characters`
  }

  return null
}

export async function createPasswordEnvelope(
  vaultId: string,
  dataKey: Uint8Array,
  password: string,
  settings?: KdfSettings,
): Promise<PasswordEnvelope> {
  const problem = validatePassword(password)

  if (problem) throw new RangeError(problem)

  const kdf = createKdfParameters(settings ?? (await calibrateKdf()))
  const keyEncryptionKey = await deriveKeyEncryptionKey(password, kdf)
  const additionalData = passwordAdditionalData(vaultId)

  return { kdf, wrappedDataKey: await sealBytes(keyEncryptionKey, dataKey, additionalData) }
}

export async function unlockWithPassword(
  record: VaultRecord,
  password: string,
): Promise<Uint8Array> {
  assertVaultRecord(record)

  if (!record.password) throw new InvalidPasswordError('This vault has no password')

  const { kdf, wrappedDataKey } = record.password
  const keyEncryptionKey = await deriveKeyEncryptionKey(password, kdf)
  const additionalData = passwordAdditionalData(record.vaultId)
  const dataKey = await openBytes(keyEncryptionKey, wrappedDataKey, additionalData)

  if (!dataKey) throw new InvalidPasswordError()

  return dataKey
}

export async function setPassword(
  record: VaultRecord,
  dataKey: Uint8Array,
  password: string,
  kdf?: KdfSettings,
): Promise<VaultRecord> {
  assertVaultRecord(record)
  assertDataKey(dataKey)

  return {
    ...record,
    password: await createPasswordEnvelope(record.vaultId, dataKey, password, kdf),
  }
}

export function removePassword(record: VaultRecord): VaultRecord {
  assertVaultRecord(record)

  if (record.passkeys.length === 0) throw new LastUnlockMethodError()

  return { ...record, password: null }
}
