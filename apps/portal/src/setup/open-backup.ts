import { extendedKeyPublicKey, networks } from '@saffron/core'
import { backupKeyPaths, openBackup, type WalletBackup } from '@saffron/miniscript'
import { portalNetwork } from '../config'
import { extendedKeyOf, keyFormatHint, normalizedKey } from './key-expression'

const wrongKeyMessage = "This key doesn't open the backup"
const wrongLedgerMessage = "None of this Ledger's keys opens the backup"

// The backup, and the extended key that opened it: the key of the account opening it.
export type OpenedBackup = { backup: WalletBackup; extendedKey: string }

// A backup opens with any of the wallet's keys: one pasted, or the one Saffron hands over with it.
export function openWithKey(contents: string, key: string): OpenedBackup {
  const normalized = normalizedKey(key)

  if (!normalized) throw new Error(keyFormatHint)

  const extendedKey = extendedKeyOf(normalized)
  const backup = openBackup(contents, publicKeysOf(extendedKey))

  if (!backup) throw new Error(wrongKeyMessage)

  return { backup, extendedKey }
}

// The Ledger's key at each path a cosigner's key may be, until one opens the backup.
export async function openWithLedger(contents: string): Promise<OpenedBackup> {
  const paths = backupKeyPaths(contents, portalNetwork)
  const { withLedger } = await import('@saffron/ledger')
  const opened = await withLedger(portalNetwork, 'pick', async ({ client, network }) => {
    for (const path of paths) {
      const extendedKey = await client.getExtendedPubkey(path, false)
      const backup = openBackup(contents, [extendedKeyPublicKey(extendedKey, networks[network])])

      if (backup) return { backup, extendedKey }
    }

    return null
  })

  if (!opened) throw new Error(wrongLedgerMessage)

  return opened
}

// A key is written in one network's versions, so one of another network than the portal's reads
// as none.
export function publicKeysOf(extendedKey: string): Uint8Array[] {
  try {
    return [extendedKeyPublicKey(extendedKey, networks[portalNetwork])]
  } catch {
    return []
  }
}
