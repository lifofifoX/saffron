import { isSealedBox } from './aes-gcm'
import { dataKeyLength } from './data-key'
import { base64ByteLength, isBase64Url } from './encoding'
import { TamperedVaultError } from './errors'
import { isObject } from './guards'
import { isKdfParameters } from './kdf'
import { prfSaltLength } from './rules'
import type { PasskeyEnvelope, PasswordEnvelope, VaultRecord } from './types'

export { prfSaltLength }
export const vaultIdLength = 16

const vaultIdPattern = new RegExp(`^[0-9a-f]{${vaultIdLength * 2}}$`)

export function isVaultRecord(value: unknown): value is VaultRecord {
  if (!isObject(value) || value.format !== 'saffron-vault' || value.version !== 1) return false
  if (!isVaultId(value.vaultId)) return false
  if (value.password !== null && !isPasswordEnvelope(value.password)) return false
  if (!Array.isArray(value.passkeys) || !value.passkeys.every(isPasskeyEnvelope)) return false

  const credentialIds = new Set(value.passkeys.map((passkey) => passkey.credentialId))

  return credentialIds.size === value.passkeys.length
}

export function assertVaultRecord(record: unknown): asserts record is VaultRecord {
  if (!isVaultRecord(record)) throw new TamperedVaultError('Vault record is malformed')
}

export function isVaultId(value: unknown): value is string {
  return typeof value === 'string' && vaultIdPattern.test(value)
}

export function isCredentialId(value: unknown): value is string {
  return typeof value === 'string' && isBase64Url(value)
}

export function isPrfSalt(value: unknown): value is string {
  return typeof value === 'string' && base64ByteLength(value) === prfSaltLength
}

function isPasswordEnvelope(value: unknown): value is PasswordEnvelope {
  if (!isObject(value)) return false

  return isKdfParameters(value.kdf) && isSealedBox(value.wrappedDataKey, dataKeyLength)
}

function isPasskeyEnvelope(value: unknown): value is PasskeyEnvelope {
  if (!isObject(value) || typeof value.label !== 'string') return false

  return (
    isCredentialId(value.credentialId) &&
    isPrfSalt(value.prfSalt) &&
    isTimestamp(value.createdAt) &&
    isSealedBox(value.wrappedDataKey, dataKeyLength)
  )
}

function isTimestamp(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
