import { extendedKeyPublicKey, networks } from '@saffron/core'
import { analyzeWallet, encryptBackup, encryptedBackupText } from '@saffron/miniscript'

export type BackupDetails = {
  name: string
  network: string
  keyNames: unknown[]
  createdAtHeight: number
}

// A regtest wallet's backup sealed as Saffron seals one, with details Saffron itself wouldn't write.
export function sealedBackup(descriptor: string, details: BackupDetails): string {
  const analysis = analyzeWallet(descriptor, 'regtest')
  const encoder = new TextEncoder()

  return encryptedBackupText(
    encryptBackup({
      publicKeys: analysis.keys.map((key) =>
        extendedKeyPublicKey(key.extendedKey, networks.regtest),
      ),
      derivationPaths: analysis.keys.flatMap((key) =>
        key.originPath ? [`m/${key.originPath}`] : [],
      ),
      contents: [
        { kind: 'descriptor', text: analysis.descriptor },
        {
          kind: 'vendor',
          tag: encoder.encode('saffron'),
          data: encoder.encode(JSON.stringify(details)),
        },
      ],
    }),
  )
}
