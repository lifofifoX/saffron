import { dataAdditionalData } from './additional-data'
import { decodeSealedBox, decryptBytes, importAesKey, sealBytes } from './aes-gcm'
import { assertDataKey } from './data-key'
import { decodeUtf8, encodeUtf8 } from './encoding'
import { TamperedVaultError } from './errors'
import { isVaultId } from './record'
import type { SealedBox } from './types'

export type DataKeyInput = Uint8Array | CryptoKey

export async function importDataKey(dataKey: Uint8Array): Promise<CryptoKey> {
  assertDataKey(dataKey)

  return importAesKey(dataKey)
}

export async function sealJsonString(
  dataKey: DataKeyInput,
  vaultId: string,
  purpose: string,
  json: string,
): Promise<SealedBox> {
  assertDataContext(dataKey, vaultId, purpose)

  const key = await resolveKey(dataKey)
  const plaintext = encodeUtf8(json)

  return sealBytes(key, plaintext, dataAdditionalData(vaultId, purpose)).finally(() =>
    plaintext.fill(0),
  )
}

export async function sealJson(
  dataKey: DataKeyInput,
  vaultId: string,
  purpose: string,
  value: unknown,
): Promise<SealedBox> {
  assertDataContext(dataKey, vaultId, purpose)

  const json = JSON.stringify(value)

  if (json === undefined) throw new TypeError('Value cannot be serialized as JSON')

  return sealJsonString(dataKey, vaultId, purpose, json)
}

export async function openJson<Value>(
  dataKey: DataKeyInput,
  vaultId: string,
  purpose: string,
  box: SealedBox,
): Promise<Value> {
  assertDataContext(dataKey, vaultId, purpose)

  const decoded = decodeSealedBox(box)

  if (!decoded) throw new TamperedVaultError('Sealed data is malformed')

  const key = await resolveKey(dataKey)
  const plaintext = await decryptBytes(
    key,
    decoded.nonce,
    decoded.ciphertext,
    dataAdditionalData(vaultId, purpose),
  )

  if (!plaintext) throw new TamperedVaultError('Sealed data failed authentication')

  try {
    return JSON.parse(decodeUtf8(plaintext)) as Value
  } finally {
    plaintext.fill(0)
  }
}

async function resolveKey(dataKey: DataKeyInput): Promise<CryptoKey> {
  return dataKey instanceof Uint8Array ? importAesKey(dataKey) : dataKey
}

function assertDataContext(dataKey: DataKeyInput, vaultId: string, purpose: string): void {
  if (dataKey instanceof Uint8Array) assertDataKey(dataKey)

  if (!isVaultId(vaultId)) throw new TypeError('Vault ID is malformed')
  if (purpose.length === 0) throw new TypeError('Purpose must not be empty')
}
