import {
  backupLookupTag,
  extendedKeyPublicKey,
  type FoundBackup,
  isCount,
  networks,
} from '@saffron/core'
import {
  decryptBackup,
  encryptBackup,
  encryptedBackupExtensions,
  encryptedBackupText,
  readBackupHeader,
  readEncryptedBackupText,
  secretSlots,
} from './bip138'
import { type BackupContent, commonPaths } from './bip138-encoding'
import { checkKeyNames, isKeyName } from './key-names'
import { maximumWalletKeys } from './limits'
import type { MiniscriptNetwork, WalletAnalysis, WalletKey } from './types'
import { fileSafe, maximumWalletNameLength, walletNameTooLongMessage } from './wallet-name'

// The file every member keeps to recover a miniscript wallet, written by Saffron and the portal: a
// BIP138 backup as Base64 text, which any of the wallet's keys opens. It holds the descriptor,
// which any BIP138 wallet reads, and Saffron's own details as a vendor item.
export type WalletBackup = {
  name: string
  network: MiniscriptNetwork
  descriptor: string
  keyNames: string[] // by position in the descriptor's keys
  createdAtHeight: number
}

export type BackupFile = { fileName: string; contents: string }

type BackupSource = {
  name: string
  network: MiniscriptNetwork
  analysis: WalletAnalysis
  keyNames: string[]
  createdAtHeight: number
}

type SaffronDetails = Omit<WalletBackup, 'descriptor'>

const saffronTag = new TextEncoder().encode('saffron')
const utf8Decoder = new TextDecoder('utf-8', { fatal: true })
const notSaffronMessage = "This backup wasn't made by Saffron. Add its descriptor instead."
const damagedDetailsMessage = "This backup's Saffron details are damaged"
const maximumSecrets = secretSlots(maximumWalletKeys)

// Every key opens it but Taproot's unspendable one, which BIP138 leaves out: a wallet policy's
// keys are all xpub/<0;1>/*, so the BIP excludes no other.
export function backupFile({
  name,
  network,
  analysis,
  keyNames,
  createdAtHeight,
}: BackupSource): BackupFile {
  checkKeyNames(keyNames, analysis)

  const details: SaffronDetails = { name, network, keyNames, createdAtHeight }
  const file = encryptBackup({
    publicKeys: analysis.keys.map((key) =>
      extendedKeyPublicKey(key.extendedKey, networks[network]),
    ),
    // Taproot's unspendable key opens nothing, so its origin, if it has one, isn't worth a path.
    derivationPaths: analysis.keys.flatMap((key) =>
      key.originPath && !key.unspendable ? [`m/${key.originPath}`] : [],
    ),
    contents: [
      { kind: 'descriptor', text: analysis.descriptor },
      { kind: 'vendor', tag: saffronTag, data: new TextEncoder().encode(JSON.stringify(details)) },
    ],
  })

  return {
    fileName: `saffron-${fileSafe(name)}-${analysis.checksum}${encryptedBackupExtensions.text}`,
    contents: encryptedBackupText(file),
  }
}

// The keys that open the wallet's backup: all but Taproot's unspendable one.
export function openingPublicKeys(
  analysis: WalletAnalysis,
  network: MiniscriptNetwork,
): Uint8Array[] {
  return analysis.keys.flatMap((key) =>
    key.unspendable ? [] : [extendedKeyPublicKey(key.extendedKey, networks[network])],
  )
}

// What a backup kept on chain is filed under: a lookup tag for each key that opens it.
export function backupLookupTags(analysis: WalletAnalysis, network: MiniscriptNetwork): string[] {
  return openingPublicKeys(analysis, network).map(backupLookupTag)
}

// Of the backups found on chain, the one that keeps this wallet for every member: each of its keys
// restores the wallet from it, made no later than this copy of the wallet says. Anyone who knows
// the keys can write a backup and file it under their tags, so whatever else is filed there is
// another wallet's, a backup written for some of its keys alone, which leaves the others without
// one, or one naming a later block, from which a rescan misses the wallet's earlier coins.
export function keptBackup(
  found: readonly FoundBackup[],
  analysis: WalletAnalysis,
  network: MiniscriptNetwork,
  createdAtHeight: number,
): string | null {
  const kept = found.find((backup) =>
    analysis.keys.every(
      (key) => key.unspendable || restoresFrom(backup, key, analysis, network, createdAtHeight),
    ),
  )

  return kept?.inscriptionId ?? null
}

// Whether a key of the wallet finds this backup and restores the wallet from it as Saffron restores
// one from a backup: the index files it under the key's tag, the key alone opens it to this wallet
// on this network with a name for each key, and it names the key's path unless BIP138 leaves that
// out as a common one. For a wallet already held, the backup also names no later block than the
// copy held does, createdAtHeight. An earlier one only makes a rescan longer, and copies of one
// wallet differ: one added from its descriptor says 0. Null for a wallet Saffron is yet to restore,
// which has no block to hold the backup's to.
export function restoresFrom(
  { text, filedUnder }: FoundBackup,
  key: WalletKey,
  analysis: WalletAnalysis,
  network: MiniscriptNetwork,
  createdAtHeight: number | null,
): boolean {
  try {
    const publicKey = extendedKeyPublicKey(key.extendedKey, networks[network])

    if (!filedUnder.includes(backupLookupTag(publicKey))) return false

    const opened = openBackup(text, [publicKey])

    if (opened?.descriptor !== analysis.descriptor || opened.network !== network) return false
    if (createdAtHeight !== null && opened.createdAtHeight > createdAtHeight) return false

    checkKeyNames(opened.keyNames, analysis)

    return key.originPath !== null && backupKeyPaths(text, network).includes(`m/${key.originPath}`)
  } catch {
    // Anything else filed under the key's tag, however malformed, restores nothing.
    return false
  }
}

// A backup found on chain, opened with these keys; null when they don't open it, or for anything
// else filed under a key's tag, however malformed.
export function openFoundBackup(
  text: string,
  publicKeys: readonly Uint8Array[],
): WalletBackup | null {
  try {
    return openBackup(text, publicKeys)
  } catch {
    return null
  }
}

// Where a cosigner's key may be: BIP138's common paths, which it leaves out of the backup, then
// the paths the backup names.
export function backupKeyPaths(contents: string, network: MiniscriptNetwork): string[] {
  const derivationPaths = saffronHeader(readEncryptedBackupText(contents))

  return [...new Set([...commonPaths(networks[network].coinType), ...derivationPaths])]
}

// The wallet, or null when none of these public keys opens the backup.
export function openBackup(
  contents: string,
  publicKeys: readonly Uint8Array[],
): WalletBackup | null {
  const file = readEncryptedBackupText(contents)

  saffronHeader(file)

  for (const publicKey of publicKeys) {
    const opened = decryptBackup(file, publicKey)

    if (opened) return walletOf(opened)
  }

  return null
}

// A Saffron wallet names no more paths than it has keys, and its keys fill no more secret slots
// than its most keys do, so a file a site wrote can't make each key try hundreds of secrets.
function saffronHeader(file: Uint8Array): string[] {
  const { derivationPaths, secretCount } = readBackupHeader(file)

  if (derivationPaths.length > maximumWalletKeys) {
    throw new Error(`This backup names more keys than a Saffron wallet has, ${maximumWalletKeys}`)
  }

  if (secretCount > maximumSecrets) {
    throw new Error(`This backup holds more secrets than a Saffron wallet's, ${maximumSecrets}`)
  }

  return derivationPaths
}

function walletOf(contents: BackupContent[]): WalletBackup {
  const descriptors = contents.flatMap((content) =>
    content.kind === 'descriptor' && !content.text.startsWith('{') ? [content.text] : [],
  )
  const details = contents.flatMap((content) =>
    content.kind === 'vendor' && sameBytes(content.tag, saffronTag) ? [content.data] : [],
  )
  const [descriptor] = descriptors
  const [data] = details

  if (descriptors.length !== 1 || details.length !== 1 || !descriptor || !data) {
    throw new Error(notSaffronMessage)
  }

  return { ...detailsOf(data), descriptor }
}

function detailsOf(data: Uint8Array): SaffronDetails {
  let parsed: unknown

  try {
    parsed = JSON.parse(utf8Decoder.decode(data))
  } catch {
    throw new Error(damagedDetailsMessage)
  }

  if (!isDetails(parsed)) throw new Error(damagedDetailsMessage)
  if (parsed.name.length > maximumWalletNameLength) throw new Error(walletNameTooLongMessage)

  return parsed
}

function isDetails(value: unknown): value is SaffronDetails {
  if (typeof value !== 'object' || value === null) return false

  const details = value as Record<string, unknown>

  return (
    Object.keys(details).length === 4 &&
    typeof details.name === 'string' &&
    (details.network === 'mainnet' || details.network === 'regtest') &&
    Array.isArray(details.keyNames) &&
    details.keyNames.every(isKeyName) &&
    isCount(details.createdAtHeight)
  )
}

// A wallet as its backup keeps it, read back from where the portal stored it.
export function isWalletBackup(value: unknown): value is WalletBackup {
  if (typeof value !== 'object' || value === null) return false

  const { descriptor, ...details } = value as Record<string, unknown>

  return (
    typeof descriptor === 'string' &&
    isDetails(details) &&
    details.name.length <= maximumWalletNameLength
  )
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index])
}
