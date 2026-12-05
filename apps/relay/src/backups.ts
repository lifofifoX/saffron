import {
  type BackupLookup,
  type BuildNetwork,
  ChainRequestError,
  createEsploraClient,
  defaultEndpoints,
  fullTagMessage,
  isLookupTag,
  maximumBackupRegistrationBytes,
  maximumLookupTags,
  notBackupMessage,
  parseBackupRegistration,
  readRequestBody,
  withSecurityHeaders,
} from '@saffron/chain'
import { backupInscriptionTxid, readBackupInscription } from '@saffron/core'
import { maximumWalletKeys } from '@saffron/miniscript/limits'
import type { Env } from './env'
import { requestTooLargeMessage } from './protocol'

const notFoundMessage = "The relay's Esplora server doesn't have this transaction."
const esploraFailedMessage = "The relay can't read this transaction from its Esplora server."
const unreadableRegistrationMessage = 'The relay could not read that backup to index.'
const unreadableLookupMessage = `Ask for 1 to ${maximumLookupTags} lookup tags, in hex.`

// Anyone may file a backup or look one up, from any site: what the index keeps is on chain.
const cors = { 'Access-Control-Allow-Origin': '*' }

export async function backupResponse(
  request: Request,
  env: Env,
  network: BuildNetwork,
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return withSecurityHeaders(
      new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'Access-Control-Allow-Methods': 'GET, POST',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '86400',
        },
      }),
    )
  }

  const answer =
    request.method === 'POST'
      ? await register(request, env, network)
      : request.method === 'GET'
        ? await lookUp(request, env, network)
        : new Response('Not found', { status: 404 })

  for (const [name, value] of Object.entries(cors)) answer.headers.set(name, value)

  return withSecurityHeaders(answer)
}

async function register(request: Request, env: Env, network: BuildNetwork): Promise<Response> {
  const textBody = await readRequestBody(request, maximumBackupRegistrationBytes)

  if (textBody === null) return failure(413, requestTooLargeMessage)

  const inscriptionId = parseBackupRegistration(textBody)

  if (!inscriptionId) return failure(400, unreadableRegistrationMessage)

  const esploraUrl = env.ESPLORA_URLS?.[network] ?? defaultEndpoints[network].esploraUrl
  const reveal = await revealOf(esploraUrl, backupInscriptionTxid(inscriptionId) ?? '')

  if (reveal instanceof Response) return reveal

  const backup = readBackupInscription(reveal.transactionHex)

  if (!backup || backup.tags.length > maximumWalletKeys) return failure(400, notBackupMessage)

  try {
    const uniqueTags = [...new Set(backup.tags)]
    const added = await Promise.all(
      uniqueTags.map((tag) =>
        tagStub(env, network, tag).add(inscriptionId, reveal.confirmed, esploraUrl),
      ),
    )

    return added.every(Boolean) ? new Response(null, { status: 204 }) : failure(409, fullTagMessage)
  } catch {
    // A full tag reads its oldest waiting backup from Esplora before that one gives way.
    return failure(502, esploraFailedMessage)
  }
}

async function lookUp(request: Request, env: Env, network: BuildNetwork): Promise<Response> {
  const tags = new URL(request.url).searchParams.get('tags')?.split(',') ?? []

  if (tags.length === 0 || tags.length > maximumLookupTags || !tags.every(isLookupTag)) {
    return failure(400, unreadableLookupMessage)
  }

  const uniqueTags = [...new Set(tags)]
  const lists = await Promise.all(uniqueTags.map((tag) => tagStub(env, network, tag).list()))
  const lookup: BackupLookup = {
    filed: Object.fromEntries(uniqueTags.map((tag, position) => [tag, lists[position] ?? []])),
  }

  return Response.json(lookup)
}

// A reveal the relay's Esplora has, and whether it is in a block yet.
async function revealOf(
  esploraUrl: string,
  txid: string,
): Promise<{ transactionHex: string; confirmed: boolean } | Response> {
  const esplora = createEsploraClient(esploraUrl)

  try {
    // Both are asked for at once and the hex is awaited first, so what it throws still decides the
    // answer when both fail, and the other's failure stays handled until then.
    const reading = esplora.transaction(txid)

    reading.catch(() => undefined)

    const transactionHex = await esplora.transactionHex(txid)
    const transaction = await reading

    if (!transaction) return failure(404, notFoundMessage)

    return { transactionHex, confirmed: transaction.blockHeight !== null }
  } catch (error) {
    if (error instanceof ChainRequestError && error.status === 404) {
      return failure(404, notFoundMessage)
    }

    return failure(502, esploraFailedMessage)
  }
}

function tagStub(env: Env, network: BuildNetwork, tag: string) {
  return env.BACKUPS.getByName(`${network}/${tag}`)
}

function failure(status: number, error: string): Response {
  return Response.json({ error }, { status })
}
