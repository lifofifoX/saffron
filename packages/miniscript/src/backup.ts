import {
  backupLookupTag,
  extendedKeyPublicKey,
  type FoundBackup,
  isCount,
  networks,
} from '@saffron/core'
import {
  decryptParsedBackup,
  encryptBackup,
  encryptedBackupExtensions,
  encryptedBackupText,
  type ParsedBackup,
  readBackup,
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
// restores the wallet from it. Anyone who knows the keys can write a backup and file it under
// their tags, so whatever else is filed there is another wallet's, or a backup written for some of
// its keys alone, which leaves the others without one.
export function keptBackup(
  found: readonly FoundBackup[],
  analysis: WalletAnalysis,
  network: MiniscriptNetwork,
): string | null {
  if (found.length === 0) return null

  let spendable: { key: WalletKey; publicKey: Uint8Array; tag: string }[]

  try {
    spendable = analysis.keys.flatMap((key) => {
      if (key.unspendable) return []

      const publicKey = extendedKeyPublicKey(key.extendedKey, networks[network])

      return [{ key, publicKey, tag: backupLookupTag(publicKey) }]
    })
  } catch {
    return null
  }

  if (spendable.length === 0) return found[0]?.inscriptionId ?? null

  const common = commonPaths(networks[network].coinType)
  const kept = found.find((backup) => {
    try {
      const filed = new Set(backup.filedUnder)

      if (spendable.some(({ tag }) => !filed.has(tag))) return false

      const parsed = saffronParsedBackup(backup.text)
      const paths = new Set([...common, ...parsed.derivationPaths])

      if (
        spendable.some(({ key }) => key.originPath === null || !paths.has(`m/${key.originPath}`))
      ) {
        return false
      }

      const [first, ...rest] = spendable
      const decrypted = first ? decryptParsedBackup(parsed, first.publicKey) : null

      if (!decrypted) return false

      const opened = walletOf(decrypted.contents)

      if (opened.descriptor !== analysis.descriptor || opened.network !== network) return false

      checkKeyNames(opened.keyNames, analysis)

      if (rest.length === 0) return true

      // ChaCha20-Poly1305 is not key-committing, so every other spendable key must actually hit the
      // same decryption secret first during ordered slot decryption (preventing an earlier
      // colliding slot from breaking restore for another cosigner).
      return rest.every(({ publicKey }) => {
        const openedByKey = decryptParsedBackup(parsed, publicKey)

        return (
          openedByKey !== null &&
          openedByKey.decryptionSecret.length === decrypted.decryptionSecret.length &&
          openedByKey.decryptionSecret.every(
            (byte, position) => byte === decrypted.decryptionSecret[position],
          )
        )
      })
    } catch {
      return false
    }
  })

  return kept?.inscriptionId ?? null
}

// Whether a key of the wallet finds this backup and restores the wallet from it as Saffron restores
// one from a backup: the index files it under the key's tag, the key alone opens it to this wallet
// on this network with a name for each key, and it names the key's path unless BIP138 leaves that
// out as a common one.
export function restoresFrom(
  { text, filedUnder }: FoundBackup,
  key: WalletKey,
  analysis: WalletAnalysis,
  network: MiniscriptNetwork,
): boolean {
  try {
    const publicKey = extendedKeyPublicKey(key.extendedKey, networks[network])

    if (!filedUnder.includes(backupLookupTag(publicKey)) || key.originPath === null) return false

    const parsed = saffronParsedBackup(text)
    const decrypted = decryptParsedBackup(parsed, publicKey)

    if (!decrypted) return false

    const opened = walletOf(decrypted.contents)

    if (opened.descriptor !== analysis.descriptor || opened.network !== network) return false

    checkKeyNames(opened.keyNames, analysis)

    const expectedPath = `m/${key.originPath}`

    return (
      commonPaths(networks[network].coinType).includes(expectedPath) ||
      parsed.derivationPaths.includes(expectedPath)
    )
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
  const { derivationPaths } = saffronParsedBackup(contents)

  return [...new Set([...commonPaths(networks[network].coinType), ...derivationPaths])]
}

// The wallet, or null when none of these public keys opens the backup.
export function openBackup(
  contents: string,
  publicKeys: readonly Uint8Array[],
): WalletBackup | null {
  const parsed = saffronParsedBackup(contents)

  for (const publicKey of publicKeys) {
    const decrypted = decryptParsedBackup(parsed, publicKey)

    if (decrypted) return walletOf(decrypted.contents)
  }

  return null
}

// A Saffron wallet names no more paths than it has keys, and its keys fill no more secret slots
// than its most keys do, so a file a site wrote can't make each key try hundreds of secrets.
function saffronParsedBackup(contents: string): ParsedBackup {
  const parsed = readBackup(readEncryptedBackupText(contents))

  if (parsed.derivationPaths.length > maximumWalletKeys) {
    throw new Error(`This backup names more keys than a Saffron wallet has, ${maximumWalletKeys}`)
  }

  if (parsed.secrets.length > maximumSecrets) {
    throw new Error(`This backup holds more secrets than a Saffron wallet's, ${maximumSecrets}`)
  }

  return parsed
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
