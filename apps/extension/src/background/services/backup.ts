import { type BackupFile, backupFile, type WalletBackup } from '@saffron/miniscript'
import { loadWalletState, updateWalletState } from '../state/state-store'
import type { MiniscriptWalletRecord } from '../state/wallet-state'
import { analyzeDescriptor } from './miniscript-analysis'
import { requireBackupReadsBack } from './miniscript-wallets'
import { walletKeyNames } from './wallet-key-names'

export async function exportBackup(walletId: string): Promise<BackupFile> {
  const file = await recordBackupFile(await requireMiniscriptWallet(walletId))
  const offeredAt = Date.now()

  await updateMiniscriptWallet(walletId, (wallet) => ({ ...wallet, backupOfferedAt: offeredAt }))

  return file
}

// The seed's own key in this wallet that opens its backup file and is proved when Saffron shares
// the wallet with a portal.
export async function walletOpeningKey(record: MiniscriptWalletRecord): Promise<string> {
  const analysis = await analyzeDescriptor(record.descriptor, record.network)
  const key = analysis.keys[record.localKeys[0] ?? -1]

  if (!key) throw new Error("This wallet holds none of its seed's keys")

  return key.expression
}

// The file the portal sets the wallet up from when Saffron opens it there, with this seed's key
// in the wallet to open it.
export async function walletBackup(walletId: string): Promise<{ wallet: string; key: string }> {
  const record = await requireMiniscriptWallet(walletId)

  return { wallet: (await recordBackupFile(record)).contents, key: await walletOpeningKey(record) }
}

// The popup can't tell whether a download was saved, and a Save dialog can close it, so the
// backup counts only once the user says it was, and the file reads back to this wallet.
export async function confirmBackup(walletId: string): Promise<void> {
  const record = await requireMiniscriptWallet(walletId)

  if (record.backupOfferedAt === null) throw new Error('Download the backup file first')

  await requireBackupReadsBack((await recordBackupFile(record)).contents, record)

  const exportedAt = Date.now()

  await updateMiniscriptWallet(walletId, (wallet) => ({ ...wallet, backupExportedAt: exportedAt }))
}

async function updateMiniscriptWallet(
  walletId: string,
  update: (wallet: MiniscriptWalletRecord) => MiniscriptWalletRecord,
): Promise<void> {
  await updateWalletState((state) => ({
    state: {
      ...state,
      wallets: state.wallets.map((wallet) =>
        wallet.id === walletId && wallet.kind === 'miniscript' ? update(wallet) : wallet,
      ),
    },
    result: undefined,
  }))
}

export async function requireMiniscriptWallet(walletId: string): Promise<MiniscriptWalletRecord> {
  const record = (await loadWalletState()).wallets.find((wallet) => wallet.id === walletId)

  if (record?.kind !== 'miniscript') throw new Error('Only miniscript wallets have a backup file')

  return record
}

// The wallet as its backup file keeps it.
export async function recordBackup(record: MiniscriptWalletRecord): Promise<WalletBackup> {
  const analysis = await analyzeDescriptor(record.descriptor, record.network)

  return {
    name: record.name,
    network: record.network,
    descriptor: analysis.descriptor,
    keyNames: await walletKeyNames(record, analysis),
    createdAtHeight: record.createdAtHeight,
  }
}

async function recordBackupFile(record: MiniscriptWalletRecord): Promise<BackupFile> {
  const analysis = await analyzeDescriptor(record.descriptor, record.network)
  const { name, network, keyNames, createdAtHeight } = await recordBackup(record)

  return backupFile({ name, network, analysis, keyNames, createdAtHeight })
}
