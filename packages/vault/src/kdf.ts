import { argon2id } from 'hash-wasm'
import { importAesKey } from './aes-gcm'
import { randomBytes } from './bytes'
import { base64ByteLength, decodeBase64, encodeBase64, encodeUtf8 } from './encoding'
import { TamperedVaultError } from './errors'
import { isObject } from './guards'
import type { KdfParameters, KdfSettings } from './types'

type Bounds = { minimum: number; maximum: number }

const saltLength = 16
const keyLength = 32

export const kdfBounds = {
  memoryKibibytes: { minimum: 8192, maximum: 262144 },
  iterations: { minimum: 1, maximum: 16 },
  parallelism: { minimum: 1, maximum: 4 },
} as const satisfies Record<string, Bounds>

export function isKdfSettings(value: unknown): value is KdfSettings {
  if (!isObject(value) || value.algorithm !== 'argon2id') return false

  return (
    isWithin(value.memoryKibibytes, kdfBounds.memoryKibibytes) &&
    isWithin(value.iterations, kdfBounds.iterations) &&
    isWithin(value.parallelism, kdfBounds.parallelism)
  )
}

export function isKdfParameters(value: unknown): value is KdfParameters {
  if (!isObject(value) || typeof value.salt !== 'string') return false

  const decodedLength = base64ByteLength(value.salt)

  return decodedLength !== null && decodedLength >= saltLength && isKdfSettings(value)
}

export function createKdfParameters(settings: KdfSettings): KdfParameters {
  if (!isKdfSettings(settings)) throw new RangeError('KDF settings are out of bounds')

  return {
    algorithm: 'argon2id',
    memoryKibibytes: settings.memoryKibibytes,
    iterations: settings.iterations,
    parallelism: settings.parallelism,
    salt: encodeBase64(randomBytes(saltLength)),
  }
}

export async function hashPassword(
  password: Uint8Array,
  salt: Uint8Array,
  settings: KdfSettings,
): Promise<Uint8Array> {
  return argon2id({
    password,
    salt,
    parallelism: settings.parallelism,
    iterations: settings.iterations,
    memorySize: settings.memoryKibibytes,
    hashLength: keyLength,
    outputType: 'binary',
  })
}

export async function deriveKeyEncryptionKey(
  password: string,
  parameters: KdfParameters,
): Promise<CryptoKey> {
  const salt = isKdfParameters(parameters) ? decodeBase64(parameters.salt) : null

  if (!salt) throw new TamperedVaultError('KDF parameters are out of bounds')

  // NFC so the same password typed with composed or decomposed characters derives the same key
  const passwordBytes = encodeUtf8(password.normalize('NFC'))
  const keyBytes = await hashPassword(passwordBytes, salt, parameters).finally(() =>
    passwordBytes.fill(0),
  )

  return importAesKey(keyBytes).finally(() => keyBytes.fill(0))
}

function isWithin(value: unknown, bounds: Bounds): boolean {
  if (typeof value !== 'number' || !Number.isInteger(value)) return false

  return value >= bounds.minimum && value <= bounds.maximum
}
