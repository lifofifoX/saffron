import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ChainRequestError,
  createEsploraClient,
  createOrdClient,
  type Fetcher,
  historyPageSize,
} from '../src'
import {
  joinUrl,
  maximumAnswerBytes,
  readAnswer,
  redirectMessage,
  requestText,
  tooLargeMessage,
} from '../src/http'
import { fakeFetcher, opaqueRedirect } from './fake-fetcher'
import { rawTransaction } from './raw-transaction'

const noRetries: number[] = []
const { hex: transactionHex, txid } = rawTransaction()

const stalledFetcher: Fetcher = (_url, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  })

async function failure(promise: Promise<unknown>): Promise<ChainRequestError> {
  const error = await promise.catch((caught: unknown) => caught)

  if (!(error instanceof ChainRequestError)) throw new Error('Expected a ChainRequestError')

  return error
}

describe('chain requests', () => {
  it('bypass the HTTP cache, because indexers send max-age headers on live data', async () => {
    const caches: (RequestCache | undefined)[] = []
    const fetcher: Fetcher = async (_url, init) => {
      caches.push(init?.cache)

      return new Response(transactionHex)
    }

    await createEsploraClient('http://esplora', fetcher).transactionHex(txid)

    expect(caches).toEqual(['no-store'])
  })

  it('follow no redirect, for a GET or a POST', async () => {
    const fetcher = fakeFetcher({
      [`http://esplora/tx/${txid}/hex`]: { redirect: 'http://elsewhere/hex' },
      'http://esplora/addresses/txs?max_txs=5': { redirect: 'http://elsewhere/txs' },
      'http://elsewhere/hex': { body: '0200' },
      'http://elsewhere/txs': { body: [] },
    })
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [1, 1])
    const errors = [
      await failure(esplora.transactionHex(txid)),
      await failure(esplora.addressesTransactions(['bc1q'])),
    ]

    expect(errors.map((error) => error.message)).toEqual([redirectMessage, redirectMessage])
    expect(fetcher.requests).toEqual([
      `http://esplora/tx/${txid}/hex`,
      'http://esplora/addresses/txs?max_txs=5',
    ])
  })

  it('time out a stalled Esplora request', async () => {
    const error = await failure(
      createEsploraClient('http://esplora', stalledFetcher, 20, noRetries).transactionHex(txid),
    )

    expect(error.message).toBe('Request timed out')
    expect(error.url).toBe(`http://esplora/tx/${txid}/hex`)
  })

  it('time out a stalled ord request', async () => {
    const error = await failure(createOrdClient('http://ord', stalledFetcher, 20).outputs(['a:0']))

    expect(error.message).toBe('Request timed out')
  })

  it('time out a response body that never finishes', async () => {
    const fetcher: Fetcher = async (_url, init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason))
          },
        }),
      )

    const error = await failure(
      createEsploraClient('http://esplora', fetcher, 20, noRetries).transactionHex(txid),
    )

    expect(error.message).toBe('Request timed out')
  })

  it('honor a caller abort signal alongside the timeout', async () => {
    const controller = new AbortController()
    const request = requestText(stalledFetcher, 'http://esplora/tx', { signal: controller.signal })

    controller.abort(new Error('closed'))

    expect((await failure(request)).message).toBe('Request failed: closed')
  })

  it('include the trimmed response body in HTTP errors', async () => {
    const fetcher: Fetcher = async () =>
      new Response(
        'sendrawtransaction RPC error:\n {"code":-26,"message":"min relay fee not met"}\n',
        {
          status: 400,
        },
      )
    const error = await failure(createEsploraClient('http://esplora', fetcher).broadcast('0200'))

    expect(error.status).toBe(400)
    expect(error.message).toBe(
      'HTTP 400: sendrawtransaction RPC error: {"code":-26,"message":"min relay fee not met"}',
    )
  })

  it('cap long error bodies', async () => {
    const fetcher: Fetcher = async () => new Response('x'.repeat(5_000), { status: 502 })
    const error = await failure(
      createEsploraClient('http://esplora', fetcher, 1_000, noRetries).transactionHex(txid),
    )

    expect(error.message).toBe(`HTTP 502: ${'x'.repeat(200)}…`)
  })
})

describe('chain answers', () => {
  const url = 'http://esplora/tx'
  const megabyte = new Uint8Array(1024 * 1024).fill(0x61)
  const limit = 3 * megabyte.length

  // A body sent a chunk at a time, with no content-length, as a server streams one.
  function streamed(chunks: Iterable<Uint8Array>): Response {
    const iterator = chunks[Symbol.iterator]()

    return new Response(
      new ReadableStream({
        pull(controller) {
          const { done, value } = iterator.next()

          if (done) controller.close()
          else controller.enqueue(value)
        },
      }),
    )
  }

  function declaring(bytes: number, status = 200): Response {
    return new Response('{}', { status, headers: { 'content-length': String(bytes) } })
  }

  function* megabytes(count: number): Generator<Uint8Array> {
    for (let sent = 0; sent < count; sent += 1) yield megabyte
  }

  it('fail past the limit, whatever the content-length says', async () => {
    const oneMore = streamed([...megabytes(limit / megabyte.length), new Uint8Array(1)])

    for (const response of [declaring(limit + 1), oneMore]) {
      const error = await failure(readAnswer(response, url, limit))

      expect(error.message).toBe(tooLargeMessage)
      expect(error.status).toBe(200)
    }
  })

  it('read one at the limit', async () => {
    const text = await readAnswer(streamed(megabytes(limit / megabyte.length)), url, limit)

    expect(text.length).toBe(limit)
  })

  it("fail one from Esplora or ord past the limit of theirs, and don't ask for it again", async () => {
    const calls: string[] = []
    const fetcher: Fetcher = async (asked) => {
      calls.push(asked)

      return declaring(maximumAnswerBytes + 1, 502)
    }
    const esplora = createEsploraClient('http://esplora', fetcher, 1_000, [1, 1])

    expect((await failure(esplora.transactionHex(txid))).message).toBe(tooLargeMessage)
    expect(calls).toHaveLength(1)
  })

  // Anyone can pay an address with transactions that are large as JSON, and a sync reads them.
  it('read the largest page of history an honest Esplora sends, in a string V8 can hold', () => {
    const blockWeight = 4_000_000
    const jsonBytesForWitnessByte = 25
    const longestString = 2 ** 29 - 24

    expect(maximumAnswerBytes).toBeGreaterThan(
      historyPageSize * blockWeight * jsonBytesForWitnessByte,
    )
    expect(maximumAnswerBytes).toBeLessThan(longestString)
  })

  it('read text whose characters span chunks', async () => {
    const chunks = [[0xc3], [0xbc, 0xe2], [0x82], [0xac, 0xf0, 0x9f], [0x98, 0x80]]
    const fetcher: Fetcher = async () => streamed(chunks.map((bytes) => new Uint8Array(bytes)))

    expect(await requestText(fetcher, url)).toBe('ü€😀')
  })
})

describe('chain request retries', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function countingFetcher(replies: (() => Response)[]): Fetcher & { calls: string[] } {
    const calls: string[] = []
    const fetcher = async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`)

      const reply = replies[Math.min(calls.length, replies.length) - 1]

      if (!reply) throw new TypeError('Failed to fetch')

      return reply()
    }

    return Object.assign(fetcher, { calls })
  }

  const networkError = () => {
    throw new TypeError('Failed to fetch')
  }

  it('retries a read after network errors and returns the answer', async () => {
    const fetcher = countingFetcher([
      networkError,
      networkError,
      () => new Response(transactionHex),
    ])

    expect(
      await createEsploraClient('http://esplora', fetcher, 1_000, [1, 1]).transactionHex(txid),
    ).toBe(transactionHex)
    expect(fetcher.calls).toHaveLength(3)
  })

  it('retries rate limits and server errors twice, then reports the last failure', async () => {
    const fetcher = countingFetcher([
      () => new Response('slow down', { status: 429 }),
      () => new Response('', { status: 502 }),
      () => new Response('busy', { status: 503 }),
    ])
    const error = await failure(
      createEsploraClient('http://esplora', fetcher, 1_000, [1, 1]).transactionHex(txid),
    )

    expect(error.status).toBe(503)
    expect(fetcher.calls).toHaveLength(3)
  })

  it('retries a timed out read', async () => {
    const calls: string[] = []
    const fetcher: Fetcher = (url, init) => {
      calls.push(url)

      return stalledFetcher(url, init)
    }
    const error = await failure(
      createEsploraClient('http://esplora', fetcher, 20, [1, 1]).transactionHex(txid),
    )

    expect(error.message).toBe('Request timed out')
    expect(calls).toHaveLength(3)
  })

  it('does not retry a client error', async () => {
    const fetcher = countingFetcher([() => new Response('not found', { status: 404 })])

    expect(
      (await failure(createEsploraClient('http://esplora', fetcher).transactionHex(txid))).status,
    ).toBe(404)
    expect(fetcher.calls).toHaveLength(1)
  })

  it('does not retry a read aborted by its caller', async () => {
    const controller = new AbortController()
    let calls = 0
    const fetcher: Fetcher = (url, init) => {
      calls += 1
      queueMicrotask(() => controller.abort(new Error('cancelled')))

      return stalledFetcher(url, init)
    }

    await failure(
      createEsploraClient('http://esplora', fetcher, 1_000, [500, 1_500], (read) =>
        read(controller.signal),
      ).transactionHex(txid),
    )

    expect(calls).toBe(1)
  })

  it("does not retry a redirect, which is the server's answer, however the fetch hands it back", async () => {
    const asItCame = () =>
      new Response(null, { status: 308, headers: { Location: 'http://elsewhere/hex' } })

    for (const reply of [opaqueRedirect, asItCame]) {
      const fetcher = countingFetcher([reply])
      const error = await failure(
        createEsploraClient('http://esplora', fetcher, 1_000, [1, 1]).transactionHex(txid),
      )

      expect(error.message).toBe(redirectMessage)
      expect(error.status).toBe(reply().status)
      expect(fetcher.calls).toHaveLength(1)
    }
  })

  it('never repeats a broadcast', async () => {
    const fetcher = countingFetcher([() => new Response('busy', { status: 503 }), networkError])

    await failure(createEsploraClient('http://esplora', fetcher, 1_000, [1, 1]).broadcast('0200'))
    await failure(createEsploraClient('http://esplora', fetcher, 1_000, [1, 1]).broadcast('0200'))

    expect(fetcher.calls).toEqual(['POST http://esplora/tx', 'POST http://esplora/tx'])
  })

  it('waits as long as Retry-After asks, up to a bound', async () => {
    vi.useFakeTimers()

    const fetcher = countingFetcher([
      () => new Response('', { status: 429, headers: { 'Retry-After': '2' } }),
      () => new Response('', { status: 429, headers: { 'Retry-After': '3600' } }),
      () => new Response(transactionHex),
    ])
    const hex = createEsploraClient('http://esplora', fetcher, 1_000, [1, 1]).transactionHex(txid)

    await vi.advanceTimersByTimeAsync(1_999)
    expect(fetcher.calls).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(fetcher.calls).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(5_000)
    expect(await hex).toBe(transactionHex)
    expect(fetcher.calls).toHaveLength(3)
  })
})

describe('joining a URL', () => {
  it("drops the base's trailing slashes and the path's leading ones", () => {
    expect(joinUrl('https://ord.example.com//', '//content/abc')).toBe(
      'https://ord.example.com/content/abc',
    )
  })

  // /\/+$/ took about 4 seconds over this run of slashes.
  it('joins a base holding a long run of slashes without stalling', () => {
    const baseUrl = `https://ord.example.com${'/'.repeat(100_000)}api`
    const started = performance.now()

    expect(joinUrl(baseUrl, 'content')).toBe(`${baseUrl}/content`)
    expect(performance.now() - started).toBeLessThan(500)
  })
})
