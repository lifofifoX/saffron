import { randomBytes } from './bytes'
import { createDataKey } from './data-key'
import { encodeHex } from './encoding'
import { createPasswordEnvelope } from './password'
import { vaultIdLength } from './record'
import type { KdfSettings, VaultRecord } from './types'

export async function createVault(options: {
  password?: string
  kdf?: KdfSettings
}): Promise<{ record: VaultRecord; dataKey: Uint8Array }> {
  const vaultId = encodeHex(randomBytes(vaultIdLength))
  const dataKey = createDataKey()
  const record: VaultRecord = {
    format: 'saffron-vault',
    version: 1,
    vaultId,
    password: null,
    passkeys: [],
  }

  if (options.password === undefined) return { record, dataKey }

  try {
    const password = await createPasswordEnvelope(vaultId, dataKey, options.password, options.kdf)

    return { record: { ...record, password }, dataKey }
  } catch (error) {
    dataKey.fill(0)
    throw error
  }
}
