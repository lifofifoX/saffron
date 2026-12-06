import {
  type CollectionsRoute,
  maximumMemberLookups,
  maximumMembersRequestBytes,
  parseMembersRequest,
  readRequestBody,
  withSecurityHeaders,
} from '@saffron/chain'
import type { Env } from './env'

const notReadyMessage = "The collections aren't read yet."
const unreadableRequestMessage = `Ask about 1 to ${maximumMemberLookups} inscriptions, each with its parents.`
const tooLargeRequestMessage = 'That asks about too much at once.'

// Any wallet may ask, from any origin: the list is public, and what it asks about is its own.
const cors = { 'Access-Control-Allow-Origin': '*' }

// The answer to a request for one of this network's paths, or for none of them. A request's body
// says which inscriptions a wallet holds, so nothing here logs one, and no answer repeats what was
// asked. Every answer is for any origin and for no cache, the ones that find nothing too.
export async function collectionsResponse(
  request: Request,
  env: Env,
  route: CollectionsRoute | null,
): Promise<Response> {
  const answer = await answerOf(request, env, route)

  for (const [name, value] of Object.entries(cors)) answer.headers.set(name, value)

  return withSecurityHeaders(answer)
}

async function answerOf(
  request: Request,
  env: Env,
  route: CollectionsRoute | null,
): Promise<Response> {
  if (!route) return new Response('Not found', { status: 404 })

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
      },
    })
  }

  if (route.part === 'catalog' && request.method === 'GET') return catalog(env, route)
  if (route.part === 'members' && request.method === 'POST') return members(request, env, route)

  return new Response('Not found', { status: 404 })
}

async function catalog(env: Env, route: CollectionsRoute): Promise<Response> {
  const json = await env.COLLECTIONS.getByName(route.network).catalogJson()

  return json !== null
    ? new Response(json, { headers: { 'Content-Type': 'application/json' } })
    : failure(503, notReadyMessage)
}

async function members(request: Request, env: Env, route: CollectionsRoute): Promise<Response> {
  const text = await readRequestBody(request, maximumMembersRequestBytes)

  if (text === null) return failure(413, tooLargeRequestMessage)

  const lookups = parseMembersRequest(text)

  if (!lookups) return failure(400, unreadableRequestMessage)

  const answer = await env.COLLECTIONS.getByName(route.network).members(lookups)

  return answer ? Response.json(answer) : failure(503, notReadyMessage)
}

function failure(status: number, error: string): Response {
  return Response.json({ error }, { status })
}
