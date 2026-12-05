import { backupInscriptionTxid, type FoundBackup, readBackupInscription } from '@saffron/core'
import { backupsPrefix } from './backups-prefix'
import { chunksOf, mapWithConcurrency, requestConcurrency } from './concurrency'
import { type BuildNetwork, buildNetworks } from './default-endpoints'
import type { EsploraClient } from './esplora'
import {
  ChainRequestError,
  defaultFetcher,
  type Fetcher,
  joinUrl,
  parsedObject,
  serverAnswer,
} from './http'

// The relay's index of miniscript wallets' backups on chain, kept by the lookup tag of each key that
// opens one. Registering names a reveal, which the relay reads from its Esplora and files under
// the tags the reveal carries. A finder asks by tags and reads each reveal itself, with the tags it
// carries: the relay picks which reveals a finder reads, so it can leave a backup out, but it can't
// file one under a tag the reveal lacks.

// A lookup's answer: for each tag asked, the inscription IDs the index files under it.
export type BackupLookup = { filed: Record<string, string[]> }

export const maximumLookupTags = 64
export const maximumBackupsPerTag = 64
// The most of an index's answer Saffron reads. Its largest honest one lists 64 inscriptions under
// each of 64 tags, about 300 KB, and Saffron asks other people's portals too.
export const maximumIndexAnswerBytes = 1024 * 1024
// A registration names one inscription ID in JSON, about 90 bytes.
export const maximumBackupRegistrationBytes = 1024
export const notBackupMessage = "This transaction isn't a Saffron backup inscription."
export const fullTagMessage = 'A key in this backup has as many backups on the index as it keeps.'

const tagPattern = /^[0-9a-f]{64}$/

export function backupIndexPath(network: BuildNetwork): string {
  return `${backupsPrefix}${network}`
}

export function backupNetworkOfPath(path: string): BuildNetwork | null {
  const network = path.startsWith(backupsPrefix) ? path.slice(backupsPrefix.length) : ''

  return buildNetworks.find((name) => name === network) ?? null
}

export function isLookupTag(value: string): boolean {
  return tagPattern.test(value)
}

// The inscription a registration names, when it names one a reveal's first input made.
export function parseBackupRegistration(text: string): string | null {
  const { inscriptionId } = parsedObject(text) ?? {}

  return typeof inscriptionId === 'string' && backupInscriptionTxid(inscriptionId)
    ? inscriptionId
    : null
}

// A lookup's answer, when it answers each of these tags and no other, with no more inscriptions under
// a tag than a tag keeps.
export function parseBackupLookup(text: string, tags: readonly string[]): BackupLookup | null {
  const { filed } = parsedObject(text) ?? {}

  if (typeof filed !== 'object' || filed === null || Array.isArray(filed)) return null

  const lists = filed as Record<string, unknown>
  const answered = Object.keys(lists)
  const asked = new Set(tags)

  if (answered.length !== asked.size || !answered.every((tag) => asked.has(tag))) return null
  if (!answered.every((tag) => isFiledList(lists[tag]))) return null

  return { filed: lists as Record<string, string[]> }
}

function isFiledList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length <= maximumBackupsPerTag &&
    value.every((id) => typeof id === 'string' && backupInscriptionTxid(id) !== null)
  )
}

export async function registerBackup(
  indexUrl: string,
  network: BuildNetwork,
  inscriptionId: string,
  fetcher: Fetcher = defaultFetcher,
): Promise<void> {
  const answer = await indexAnswer(fetcher, indexUrl, joinUrl(indexUrl, backupIndexPath(network)), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ inscriptionId }),
  })

  if (answer.ok) return

  // The portal registers with its own relay, which answers a refusal with its reason.
  const { error } = parsedObject(answer.body) ?? {}

  throw new Error(typeof error === 'string' ? error : refusalMessage(indexUrl, answer.status))
}

function unreachableIndexMessage(indexUrl: string): string {
  return `Can't reach the backup index at ${indexUrl}.`
}

// Every backup in a block that the index files under any of these tags, read from the reveals on
// Esplora, with the tags it is filed under that its reveal carries. Saffron asks other people's
// portals too, so an index's own words never reach the screen, and it may list no more than it
// keeps for a tag.
export async function findBackups(
  indexUrl: string,
  network: BuildNetwork,
  tags: readonly string[],
  esplora: EsploraClient,
  fetcher: Fetcher = defaultFetcher,
): Promise<FoundBackup[]> {
  const filed = new Map<string, string[]>()

  const lookups = await mapWithConcurrency(
    chunksOf(tags, maximumLookupTags),
    requestConcurrency,
    (batch, signal) => lookUp(fetcher, indexUrl, network, batch, signal),
  )

  for (const lookup of lookups) {
    for (const [tag, inscriptionIds] of Object.entries(lookup.filed)) {
      for (const inscriptionId of inscriptionIds) {
        const list = filed.get(inscriptionId)

        if (list) list.push(tag)
        else filed.set(inscriptionId, [tag])
      }
    }
  }

  const found = await mapWithConcurrency(
    [...filed],
    requestConcurrency,
    ([inscriptionId, filedUnder]) => foundBackup(inscriptionId, filedUnder, esplora),
  )

  return found.filter((backup): backup is FoundBackup => backup !== null)
}

async function lookUp(
  fetcher: Fetcher,
  indexUrl: string,
  network: BuildNetwork,
  tags: readonly string[],
  signal?: AbortSignal,
): Promise<BackupLookup> {
  const url = `${joinUrl(indexUrl, backupIndexPath(network))}?tags=${tags.join(',')}`
  const answer = await indexAnswer(fetcher, indexUrl, url, signal ? { signal } : {})

  if (!answer.ok) throw new Error(refusalMessage(indexUrl, answer.status))

  const lookup = parseBackupLookup(answer.body, tags)

  if (!lookup) throw new Error(`The backup index at ${indexUrl} returned an invalid list`)

  return lookup
}

async function foundBackup(
  inscriptionId: string,
  filedUnder: string[],
  esplora: EsploraClient,
): Promise<FoundBackup | null> {
  const txid = backupInscriptionTxid(inscriptionId) ?? ''

  try {
    // Pair the verified raw transaction with its compact status in parallel: the index files a
    // reveal from the mempool, where it can still be replaced or dropped, so only one in a block
    // holds a backup.
    const [transaction, status] = await Promise.all([
      esplora.decodedTransaction(txid),
      esplora.transactionStatus(txid),
    ])

    if (!status.confirmed) return null

    const backup = readBackupInscription(transaction)

    if (!backup) return null

    // Only the tags the reveal carries file it, and one filed under none of them holds no backup
    // the finder asked for.
    const carriedTags = new Set(backup.tags)
    const carried = filedUnder.filter((tag) => carriedTags.has(tag))

    if (carried.length === 0) return null

    return { inscriptionId, text: backup.text, filedUnder: carried }
  } catch (error) {
    // A reveal replaced or dropped after the index filed it holds no backup.
    if (error instanceof ChainRequestError && error.status === 404) return null

    throw error
  }
}

function indexAnswer(
  fetcher: Fetcher,
  indexUrl: string,
  url: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; body: string }> {
  return serverAnswer(fetcher, url, init, maximumIndexAnswerBytes, {
    name: `The backup index at ${indexUrl}`,
    unreachableMessage: unreachableIndexMessage(indexUrl),
  })
}

function refusalMessage(indexUrl: string, status: number): string {
  return `The backup index at ${indexUrl} returned HTTP ${status}`
}
