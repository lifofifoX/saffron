import { readRequestBody, withSecurityHeaders } from '@saffron/chain'
import { maximumPortalTextLength } from '@saffron/core'
import type { Account } from './account'
import type { Env } from './env'
import { sha256Hex } from './hashes'
import {
  type AccountError,
  type AccountRoute,
  isSession,
  maximumSignInRequestBytes,
  maximumWalletListRequestBytes,
  parseObject,
  parseWalletListWrite,
  requestTooLargeMessage,
  signInAgainMessage,
} from './protocol'

type AccountStub = DurableObjectStub<Account>

const unreadableRequestMessage = 'The relay could not read that request'

// The account API answers the portal alone: a browser lets no other site read its answers, and
// every write needs a signature or a session anyway.
export async function accountResponse(
  request: Request,
  env: Env,
  route: AccountRoute,
): Promise<Response> {
  const cors = {
    'Access-Control-Allow-Origin': env.PORTAL_ORIGIN,
    Vary: 'Origin',
  }

  if (request.method === 'OPTIONS') {
    return withSecurityHeaders(
      new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '86400',
        },
      }),
    )
  }

  const answer = await routed(request, env.ACCOUNTS.getByName(route.accountId), route)

  for (const [name, value] of Object.entries(cors)) answer.headers.set(name, value)

  return withSecurityHeaders(answer)
}

async function routed(request: Request, account: AccountStub, route: AccountRoute) {
  if (route.part === 'sessions' && request.method === 'POST') {
    return signIn(request, account, route.accountId)
  }

  if (!['DELETE', 'GET', 'PUT'].includes(request.method)) {
    return new Response('Not found', { status: 404 })
  }

  const sessionHash = await sessionHashOf(request)

  if (!sessionHash) return failure(401, signInAgainMessage)

  if (route.part === 'sessions' && request.method === 'DELETE') {
    await account.signOut(sessionHash)

    return new Response(null, { status: 204 })
  }

  if (route.part === 'wallets' && request.method === 'GET') {
    const list = await account.readList(sessionHash)

    return list ? Response.json(list) : failure(401, signInAgainMessage)
  }

  if (route.part === 'wallets' && request.method === 'PUT') {
    return writeList(request, account, sessionHash)
  }

  return new Response('Not found', { status: 404 })
}

async function signIn(request: Request, account: AccountStub, accountId: string) {
  const textBody = await readRequestBody(request, maximumSignInRequestBytes)

  if (textBody === null) return failure(413, requestTooLargeMessage)

  const body = parseObject(textBody)
  const { text, signature } = body ?? {}

  if (typeof text !== 'string' || typeof signature !== 'string') {
    return failure(400, unreadableRequestMessage)
  }

  if (text.length > maximumPortalTextLength || signature.length > maximumPortalTextLength) {
    return failure(400, unreadableRequestMessage)
  }

  const result = await account.signIn(accountId, text, signature)

  return result.ok ? Response.json(result.answer) : failure(401, result.error)
}

async function writeList(request: Request, account: AccountStub, sessionHash: string) {
  const textBody = await readRequestBody(request, maximumWalletListRequestBytes)

  if (textBody === null) return failure(413, requestTooLargeMessage)

  const write = parseWalletListWrite(textBody)

  if (!write) return failure(400, unreadableRequestMessage)

  const result = await account.writeList(sessionHash, write)

  if (!result) return failure(401, signInAgainMessage)
  if (!result.ok) return Response.json(result.current, { status: 409 })

  return Response.json({ version: result.version })
}

async function sessionHashOf(request: Request): Promise<string | null> {
  const header = request.headers.get('Authorization') ?? ''
  const session = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : ''

  return isSession(session) ? sha256Hex(session) : null
}

function failure(status: number, error: string): Response {
  const body: AccountError = { error }

  return Response.json(body, { status })
}
