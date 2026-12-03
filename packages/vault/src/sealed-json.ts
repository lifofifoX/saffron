import { dataAdditionalData } from './additional-data'
import { importAesKey, isSealedBox, openBytes, sealBytes } from './aes-gcm'
import { assertDataKey } from './data-key'
import { decodeUtf8, encodeUtf8 } from './encoding'
import { TamperedVaultError } from './errors'
import { isVaultId } from './record'
import type { SealedBox } from './types'

export async function sealJson(
  dataKey: Uint8Array,
  vaultId: string,
  purpose: string,
  value: unknown,
): Promise<SealedBox> {
  assertDataContext(dataKey, vaultId, purpose)

  const json = JSON.stringify(value)

  if (json === undefined) throw new TypeError('Value cannot be serialized as JSON')

  const plaintext = encodeUtf8(json)
  const key = await importAesKey(dataKey)

  return sealBytes(key, plaintext, dataAdditionalData(vaultId, purpose)).finally(() =>
    plaintext.fill(0),
  )
}

export async function openJson<Value>(
  dataKey: Uint8Array,
  vaultId: string,
  purpose: string,
  box: SealedBox,
): Promise<Value> {
  assertDataContext(dataKey, vaultId, purpose)

  if (!isSealedBox(box)) throw new TamperedVaultError('Sealed data is malformed')

  const key = await importAesKey(dataKey)
  const plaintext = await openBytes(key, box, dataAdditionalData(vaultId, purpose))

  if (!plaintext) throw new TamperedVaultError('Sealed data failed authentication')

  try {
    return JSON.parse(decodeUtf8(plaintext)) as Value
  } finally {
    plaintext.fill(0)
  }
}

function assertDataContext(dataKey: Uint8Array, vaultId: string, purpose: string): void {
  assertDataKey(dataKey)

  if (!isVaultId(vaultId)) throw new TypeError('Vault ID is malformed')
  if (purpose.length === 0) throw new TypeError('Purpose must not be empty')
}
