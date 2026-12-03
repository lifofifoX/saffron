import { passkeyAdditionalData, passkeyKeyInfo } from './additional-data'
import { openBytes, sealBytes } from './aes-gcm'
import { withWipedCopy } from './bytes'
import { assertDataKey } from './data-key'
import { decodeBase64, encodeUtf8 } from './encoding'
import { InvalidPasskeyError, LastUnlockMethodError, TamperedVaultError } from './errors'
import { assertVaultRecord, isCredentialId, isPrfSalt } from './record'
import type { PasskeyEnrollment, PasskeyEnvelope, VaultRecord } from './types'

const minimumPrfOutputLength = 32

export async function addPasskey(
  record: VaultRecord,
  dataKey: Uint8Array,
  passkey: PasskeyEnrollment,
): Promise<VaultRecord> {
  assertVaultRecord(record)
  assertDataKey(dataKey)
  assertEnrollment(passkey)

  if (record.passkeys.some((existing) => existing.credentialId === passkey.credentialId)) {
    throw new Error('This passkey is already enrolled')
  }

  const { vaultId } = record
  const { credentialId, prfSalt, prfOutput, label } = passkey
  const wrappingKey = await derivePasskeyKey(vaultId, credentialId, prfSalt, prfOutput)
  const additionalData = passkeyAdditionalData(vaultId, credentialId)
  const envelope: PasskeyEnvelope = {
    credentialId,
    prfSalt,
    label,
    createdAt: Date.now(),
    wrappedDataKey: await sealBytes(wrappingKey, dataKey, additionalData),
  }

  return { ...record, passkeys: [...record.passkeys, envelope] }
}

export async function unlockWithPasskey(
  record: VaultRecord,
  credentialId: string,
  prfOutput: Uint8Array,
): Promise<Uint8Array> {
  assertVaultRecord(record)

  const envelope = record.passkeys.find((passkey) => passkey.credentialId === credentialId)

  if (!envelope) throw new InvalidPasskeyError('This passkey is not enrolled in the vault')
  if (prfOutput.length < minimumPrfOutputLength) throw new InvalidPasskeyError()

  const { vaultId } = record
  const wrappingKey = await derivePasskeyKey(vaultId, credentialId, envelope.prfSalt, prfOutput)
  const additionalData = passkeyAdditionalData(vaultId, credentialId)
  const dataKey = await openBytes(wrappingKey, envelope.wrappedDataKey, additionalData)

  if (!dataKey) throw new InvalidPasskeyError()

  return dataKey
}

export function removePasskey(record: VaultRecord, credentialId: string): VaultRecord {
  assertVaultRecord(record)

  const passkeys = record.passkeys.filter((passkey) => passkey.credentialId !== credentialId)

  if (passkeys.length === record.passkeys.length) {
    throw new InvalidPasskeyError('This passkey is not enrolled in the vault')
  }
  if (passkeys.length === 0 && !record.password) throw new LastUnlockMethodError()

  return { ...record, passkeys }
}

function assertEnrollment(passkey: PasskeyEnrollment): void {
  if (!isCredentialId(passkey.credentialId)) throw new TypeError('Credential ID must be base64url')
  if (!isPrfSalt(passkey.prfSalt)) throw new TypeError('PRF salt must be 32 bytes of base64')
  if (passkey.prfOutput.length < minimumPrfOutputLength) {
    throw new TypeError(`PRF output must be at least ${minimumPrfOutputLength} bytes`)
  }
}

async function derivePasskeyKey(
  vaultId: string,
  credentialId: string,
  prfSalt: string,
  prfOutput: Uint8Array,
): Promise<CryptoKey> {
  const salt = decodeBase64(prfSalt)

  if (!salt) throw new TamperedVaultError('PRF salt is malformed')

  const info = encodeUtf8(passkeyKeyInfo(vaultId, credentialId))
  const keyMaterial = await withWipedCopy(prfOutput, (copy) =>
    crypto.subtle.importKey('raw', copy, 'HKDF', false, ['deriveKey']),
  )

  // deriveKey keeps the wrapping key inside WebCrypto, so no raw key bytes are left to wipe
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}
