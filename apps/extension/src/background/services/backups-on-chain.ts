import { findBackups } from '@saffron/chain'
import {
  backupLookupTag,
  type FoundBackup,
  miniscriptAccountPath,
  networks,
  publicKeysAt,
} from '@saffron/core'
import {
  backupLookupTags,
  isEngineRefusal,
  keptBackup,
  openFoundBackup,
  restoresFrom,
  type WalletAnalysis,
} from '@saffron/miniscript'
import { buildNetwork } from '../../config/network'
import { portalOf } from '../../config/portal'
import type { BackupOnChain, WalletNetwork } from '../../shared/wallet-types'
import { loadWalletState } from '../state/state-store'
import { requireMiniscriptWallet } from './backup'
import { chainClients } from './chain-clients'
import { analyzeDescriptor, analyzeWithoutCaching } from './miniscript-analysis'
import { ensureMiniscriptEngine } from './miniscript-engine'
import { requireParent } from './miniscript-wallets'
import { withSeed } from './seed-access'
import { defaultPortal } from './trusted-portals'

// A restored seed hasn't counted its accounts, so the search goes this far past those it has.
const searchedAccounts = 10

// Each portal indexes the backups inscribed through it. A wallet's details ask its own portal, the
// default one until it has an invite link, and Find backups asks the default portal, so no other portal
// learns the seed's tags and one that's down blocks only its own lookups.

// The inscription that keeps a miniscript wallet's backup on chain, or null. The portal inscribes it.
export async function walletBackupOnChain(
  walletId: string,
): Promise<{ inscriptionId: string | null }> {
  const record = await requireMiniscriptWallet(walletId)

  const analysis = await analyzeDescriptor(record.descriptor, record.network)
  const { esplora } = await chainClients(record.network)
  const tags = backupLookupTags(analysis, record.network)
  const portal = record.inviteLink ? portalOf(record.inviteLink) : await defaultPortal()
  const found = await findBackups(portal, record.network, tags, esplora)

  return {
    inscriptionId: keptBackup(found, analysis, record.network, record.createdAtHeight),
  }
}

// The miniscript wallets Saffron lacks that a key of this seed restores from a backup on chain: its
// BIP87 keys, which are the ones Saffron offers cosigners. One backup each, and one it restores
// from, since anyone with the wallet's keys can file a copy first that Saffron couldn't.
export async function seedBackupsOnChain(
  parentWalletId: string,
): Promise<{ backups: BackupOnChain[]; portal: string }> {
  const parent = await requireParent(parentWalletId)
  const network = buildNetwork()
  const accounts = (parent.nextMiniscriptAccount ?? 0) + searchedAccounts
  const paths = Array.from({ length: accounts }, (_, account) =>
    miniscriptAccountPath(networks[network], account),
  )
  const publicKeys = await withSeed(parent.id, (seed) => publicKeysAt(seed, paths))
  const { esplora } = await chainClients(network)
  const portal = await defaultPortal()
  const found = await findBackups(portal, network, publicKeys.map(backupLookupTag), esplora)
  const held = new Set(
    (await loadWalletState()).wallets.flatMap((wallet) =>
      wallet.kind === 'miniscript' && wallet.network === network ? [wallet.descriptor] : [],
    ),
  )
  const backups = new Map<string, BackupOnChain>()

  // Loaded first: an engine that fails to load fails the search, where refusedAsNull would take its
  // plain Error for a refused descriptor.
  await ensureMiniscriptEngine()

  for (const backup of found) {
    const opened = openFoundBackup(backup.text, publicKeys)

    if (!opened || opened.network !== network) continue
    if (held.has(opened.descriptor) || backups.has(opened.descriptor)) continue

    const analysis = await analyzeWithoutCaching(opened.descriptor, network).catch(refusedAsNull)

    if (!analysis || !restoredBySeed(backup, analysis, network)) continue

    backups.set(opened.descriptor, {
      inscriptionId: backup.inscriptionId,
      name: opened.name,
      text: backup.text,
    })
  }

  return { backups: [...backups.values()], portal }
}

// The backup was found under the seed's tags alone, so a key that restores the wallet from it is
// one of the seed's. Saffron lacks the wallet, so it has no block of its own to hold the backup's
// to.
function restoredBySeed(
  backup: FoundBackup,
  analysis: WalletAnalysis,
  network: WalletNetwork,
): boolean {
  return analysis.keys.some(
    (key) => !key.unspendable && restoresFrom(backup, key, analysis, network, null),
  )
}

// A backup someone wrote may hold a descriptor the engine refuses, which restores nothing.
function refusedAsNull(error: unknown): null {
  if (isEngineRefusal(error)) return null

  throw error
}
