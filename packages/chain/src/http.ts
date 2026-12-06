export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

// A review can group related reads, abort them on failure, and wait for their response bodies.
export type TrackChainRead = <T>(
  read: (signal?: AbortSignal) => Promise<T>,
  kind?: 'transaction-hex',
) => Promise<T>
export const untrackedRead: TrackChainRead = (read) => read()

export const defaultFetcher: Fetcher = (input, init) => fetch(input, init)

export const defaultTimeoutMilliseconds = 15_000

export const defaultRetryDelaysMilliseconds: readonly number[] = [500, 1_500]

// The most of an answer from Esplora or ord that Saffron reads, so a server can't keep it reading
// without end. It is never what stops an honest answer. The largest is a page of an address's
// history, `historyPageSize` (5) transactions in `esplora.ts`, and Esplora writes up to 25 bytes
// for a witness byte, its hex and then its opcode by name in the script's asm
// (`OP_CHECKMULTISIGVERIFY` and a space at the longest). Five standard transactions, of at most
// 400,000 weight units each, are at most 50 MB, but a miner can include one that fills a block,
// 4,000,000 units, and five of those are 500,000,000 bytes, about 477 MiB. The limit sits below the
// longest string V8 holds, just under 512 MiB, past which no answer was ever read.
export const maximumAnswerBytes = 500 * 1024 * 1024

const maximumRetryAfterMilliseconds = 5_000
const errorBodyLength = 200

// An error whose words may be a server's, or name it: a request that failed, or an answer Saffron
// won't take. Saffron shows it to its user and never to a site, since a custom server's address
// can say who runs it, and where.
export class ChainError extends Error {}

export class ChainRequestError extends ChainError {
  readonly url: string
  readonly status: number | undefined
  readonly retryAfterMilliseconds: number | undefined

  constructor(message: string, url: string, status?: number, retryAfterMilliseconds?: number) {
    super(message)
    this.name = 'ChainRequestError'
    this.url = url
    this.status = status
    this.retryAfterMilliseconds = retryAfterMilliseconds
  }
}

// An answer past the limit its reader set. Asking again would only send it again.
export class AnswerTooLargeError extends ChainRequestError {}

// An answer that isn't JSON fails in the parser's words, which quote it.
export function parseAnswer<Value>(text: string): Value {
  try {
    return JSON.parse(text) as Value
  } catch (error) {
    throw new ChainError((error as Error).message)
  }
}

export function withoutTrailingSlashes(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

export function joinUrl(baseUrl: string, path: string): string {
  return `${withoutTrailingSlashes(baseUrl)}/${path.replace(/^\/+/, '')}`
}

export function redirectMessageFrom(server: string): string {
  return `${server} answered with a redirect, which isn't followed`
}

export const redirectMessage = redirectMessageFrom('The server')

export function tooLargeMessageFrom(server: string): string {
  return `${server} sent too large an answer`
}

export const tooLargeMessage = tooLargeMessageFrom('The server')

const securityHeaders = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
} as const

const securityHeaderEntries = Object.entries(securityHeaders)

// Applied by Saffron's HTTP Workers so no answer is cached, framed, sniffed or leaks a referrer,
// and a browser that reached one over HTTPS asks it over nothing else for a year.
export function withSecurityHeaders<
  T extends { headers: { set(name: string, value: string): void } },
>(response: T): T {
  for (const [name, value] of securityHeaderEntries) {
    response.headers.set(name, value)
  }

  return response
}

// Reads a Worker request body up to its byte limit, returning null when it runs past it.
export async function readRequestBody(
  request: {
    readonly body: BodyInit | null
    readonly headers: HeadersInit
    readonly url: string
  },
  limit: number,
): Promise<string | null> {
  const body = new Response(request.body, { headers: request.headers })

  try {
    return await readAnswer(body, request.url, limit)
  } catch (error) {
    if (error instanceof AnswerTooLargeError) return null

    throw error
  }
}

// The statuses fetch follows. A browser hands one it didn't follow back as an opaque redirect;
// Workers (whose types have no such response) and Node hand it back as it came.
const redirectStatuses = new Set([301, 302, 303, 307, 308])

// Every request to Esplora, ord, a backup index and the collections API, and the popup's for an
// inscription's content.
// A redirect would carry the request, with the addresses or outpoints in it (and with 307 and 308
// a POST's body), to a host the user never chose, so none is followed: it is the server's answer,
// and an error.
export async function fetchWithoutRedirects(
  url: string,
  init: RequestInit,
  fetcher: Fetcher = defaultFetcher,
): Promise<Response> {
  const response = await fetcher(url, { ...init, redirect: 'manual' })
  const type: string = response.type

  if (type === 'opaqueredirect' || redirectStatuses.has(response.status)) {
    throw new ChainRequestError(redirectMessage, url, response.status)
  }

  return response
}

export async function requestText(
  fetcher: Fetcher,
  url: string,
  init: RequestInit = {},
  timeoutMilliseconds = defaultTimeoutMilliseconds,
): Promise<string> {
  const timeout = AbortSignal.timeout(timeoutMilliseconds)
  const signal = mergeSignals(init.signal, timeout)
  let response: Response
  let body: string

  try {
    response = await fetchWithoutRedirects(url, { cache: 'no-store', ...init, signal }, fetcher)
    body = await readAnswer(response, url)
  } catch (error) {
    if (error instanceof ChainRequestError) throw error
    if (timeout.aborted) throw new ChainRequestError('Request timed out', url)

    throw new ChainRequestError(`Request failed: ${(error as Error).message}`, url)
  }

  if (response.ok) return body

  throw new ChainRequestError(
    failureMessage(response.status, body),
    url,
    response.status,
    retryAfter(response.headers.get('retry-after')),
  )
}

let sharedDecoder: TextDecoder | null = null

export function mergeSignals(
  first: AbortSignal | null | undefined,
  second: AbortSignal,
): AbortSignal
export function mergeSignals(
  first?: AbortSignal | null,
  second?: AbortSignal | null,
): AbortSignal | undefined
export function mergeSignals(
  first?: AbortSignal | null,
  second?: AbortSignal | null,
): AbortSignal | undefined {
  if (!first) return second ?? undefined
  if (!second || first === second) return first

  return AbortSignal.any([first, second])
}

// An answer from Esplora, ord, a backup index or the collections API, as text. One past the limit
// fails, by its content-length or else as its bytes pass the limit, since the header can be missing
// or wrong.
export async function readAnswer(
  response: Response,
  url: string,
  limit = maximumAnswerBytes,
): Promise<string> {
  const tooLarge = () => new AnswerTooLargeError(tooLargeMessage, url, response.status)

  if (Number(response.headers.get('content-length')) > limit) throw tooLarge()
  if (!response.body) return ''

  const reader = response.body.getReader()
  const first = await reader.read()

  if (first.done) return ''

  let length = first.value.byteLength

  if (length > limit) {
    await reader.cancel()
    throw tooLarge()
  }

  const second = await reader.read()

  if (second.done) {
    sharedDecoder ??= new TextDecoder()

    return sharedDecoder.decode(first.value)
  }

  length += second.value.byteLength

  if (length > limit) {
    await reader.cancel()
    throw tooLarge()
  }

  const decoder = new TextDecoder()
  const parts = [
    decoder.decode(first.value, { stream: true }),
    decoder.decode(second.value, { stream: true }),
  ]

  for (;;) {
    const { done, value } = await reader.read()

    if (done) return parts.join('') + decoder.decode()

    length += value.byteLength

    if (length > limit) {
      await reader.cancel()
      throw tooLarge()
    }

    parts.push(decoder.decode(value, { stream: true }))
  }
}

// An answer, whatever its status, from a server that isn't Esplora or ord: a backup index or the
// collections API. One that can't be read fails in Saffron's own words, never the server's.
export async function serverAnswer(
  fetcher: Fetcher,
  url: string,
  init: RequestInit,
  limit: number,
  server: { name: string; unreachableMessage: string },
): Promise<{ ok: boolean; status: number; body: string }> {
  const signal = mergeSignals(init.signal, AbortSignal.timeout(defaultTimeoutMilliseconds))

  try {
    const response = await fetchWithoutRedirects(
      url,
      { cache: 'no-store', ...init, signal },
      fetcher,
    )
    const body = await readAnswer(response, url, limit)

    return { ok: response.ok, status: response.status, body }
  } catch (error) {
    if (error instanceof AnswerTooLargeError) throw new Error(tooLargeMessageFrom(server.name))
    if (error instanceof ChainRequestError) throw new Error(redirectMessageFrom(server.name))

    // The fetch itself failed, or its answer stopped coming before the request timed out.
    throw new Error(server.unreachableMessage)
  }
}

export function parsedObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)

    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// Only for requests that change nothing on the server, a POST that only reads included: a
// broadcast is never repeated.
export async function readTextWithRetries(
  fetcher: Fetcher,
  url: string,
  init: RequestInit,
  timeoutMilliseconds: number,
  retryDelaysMilliseconds: readonly number[],
  trackRead: TrackChainRead = untrackedRead,
): Promise<string> {
  for (let attempt = 0; ; attempt += 1) {
    let callerSignal: AbortSignal | undefined = init.signal ?? undefined

    try {
      return await trackRead((signal) => {
        callerSignal = mergeSignals(init.signal, signal)

        return requestText(
          fetcher,
          url,
          callerSignal ? { ...init, signal: callerSignal } : init,
          timeoutMilliseconds,
        )
      })
    } catch (error) {
      const delay = retryDelaysMilliseconds[attempt]

      if (
        callerSignal?.aborted ||
        delay === undefined ||
        !(error instanceof ChainRequestError) ||
        !isTransient(error)
      ) {
        throw error
      }

      try {
        await wait(retryWait(error, delay), callerSignal)
      } catch {
        throw error
      }
    }
  }
}

function isTransient(error: ChainRequestError): boolean {
  if (error instanceof AnswerTooLargeError) return false

  return error.status === undefined || error.status === 429 || error.status >= 500
}

function retryWait(error: ChainRequestError, delay: number): number {
  const jittered = delay * (0.5 + Math.random() / 2)
  const requested = Math.min(error.retryAfterMilliseconds ?? 0, maximumRetryAfterMilliseconds)

  return Math.max(jittered, requested)
}

function retryAfter(header: string | null): number | undefined {
  if (header === null) return undefined
  if (/^\d+$/.test(header.trim())) return Number(header.trim()) * 1_000

  const date = Date.parse(header)

  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now())
}

function wait(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return new Promise((resolve) => setTimeout(resolve, milliseconds))
  if (signal.aborted) return Promise.reject(signal.reason)

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, milliseconds)

    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function failureMessage(status: number, body: string): string {
  const detail = collapsedExcerpt(body, errorBodyLength)

  if (!detail) return `HTTP ${status}`
  if (detail.length <= errorBodyLength) return `HTTP ${status}: ${detail}`

  return `HTTP ${status}: ${detail.slice(0, errorBodyLength)}…`
}

const whitespaceCharacter = /\s/

// Collapses whitespace up to `limit + 1` characters without scanning multi-megabyte error bodies.
function collapsedExcerpt(body: string, limit: number): string {
  let result = ''
  let inWhitespace = false

  for (let index = 0; index < body.length; index += 1) {
    const character = body[index] as string

    if (whitespaceCharacter.test(character)) {
      if (result.length > 0) inWhitespace = true
      continue
    }

    if (inWhitespace) {
      result += ' '
      inWhitespace = false
      if (result.length > limit) return result
    }

    result += character
    if (result.length > limit) return result
  }

  return result
}
