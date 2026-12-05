import type { CompileRequest, PsbtRequest } from '@saffron/miniscript'
import { afterEach, expect, it, vi } from 'vitest'
import { compilePolicy, EngineUnavailableError, updatePsbt } from '../src/engine/engine-client'
import type { EngineMessage, EngineRequest } from '../src/engine/engine-messages'

type MessageListener = (event: { data: EngineMessage }) => void
type ErrorListener = (event: { message: string }) => void

class FakeWorker {
  static latest: FakeWorker
  static started = 0
  listeners: MessageListener[] = []
  errorListeners: ErrorListener[] = []
  posted: EngineRequest[] = []

  constructor() {
    FakeWorker.latest = this
    FakeWorker.started += 1
  }

  addEventListener(type: string, listener: MessageListener | ErrorListener) {
    if (type === 'message') this.listeners.push(listener as MessageListener)
    if (type === 'error') this.errorListeners.push(listener as ErrorListener)
  }

  postMessage(request: EngineRequest) {
    this.posted.push(request)
  }

  terminate() {}

  send(data: EngineMessage) {
    for (const listener of this.listeners) listener({ data })
  }

  fail(message: string) {
    for (const listener of this.errorListeners) listener({ message })
  }
}

// The client with no worker started yet, whatever the tests before left it with.
async function freshClient() {
  vi.resetModules()
  vi.stubGlobal('Worker', FakeWorker)

  return import('../src/engine/engine-client')
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('names only the compile that ran too long, not the calls stopped with it', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', FakeWorker)

  const compiling = compilePolicy({} as CompileRequest)
  const worker = FakeWorker.latest

  worker.send({ kind: 'loaded' })
  await vi.waitFor(() => expect(worker.posted).toHaveLength(1))

  const updating = updatePsbt({} as PsbtRequest)

  await vi.waitFor(() => expect(worker.posted).toHaveLength(2))
  worker.send({ kind: 'started', id: worker.posted[0]?.id ?? 0 })

  const results = Promise.allSettled([compiling, updating])

  await vi.advanceTimersByTimeAsync(20_000)

  const reasons = (await results).map((result) => result.status === 'rejected' && result.reason)

  expect(reasons.map((reason) => reason.message)).toEqual([
    'The miniscript engine took too long on this policy. Try a simpler one.',
    'The miniscript engine stopped. Try again.',
  ])
  // The compile that ran too long was refused; the call stopped with it got no answer at all, and
  // a caller that reads a refusal as an answer must be able to tell.
  expect(reasons.map((reason) => reason instanceof EngineUnavailableError)).toEqual([false, true])
})

it('tells the engine failing to load from the engine refusing a call', async () => {
  vi.stubGlobal('Worker', FakeWorker)

  const failing = compilePolicy({} as CompileRequest)

  FakeWorker.latest.send({ kind: 'load-failed', error: 'The engine did not load' })
  await expect(failing).rejects.toBeInstanceOf(EngineUnavailableError)

  const refused = compilePolicy({} as CompileRequest)
  const worker = FakeWorker.latest

  worker.send({ kind: 'loaded' })
  await vi.waitFor(() => expect(worker.posted).toHaveLength(1))
  worker.send({ kind: 'reply', id: worker.posted[0]?.id ?? 0, ok: false, error: 'Not a policy' })

  await expect(refused).rejects.toThrow('Not a policy')
  await expect(refused).rejects.not.toBeInstanceOf(EngineUnavailableError)
})

it('starts the worker ahead of the first call, which waits for that worker to load', async () => {
  const client = await freshClient()
  const before = FakeWorker.started

  client.startEngine()
  client.startEngine()

  const worker = FakeWorker.latest
  const compiling = client.compilePolicy({} as CompileRequest)

  expect(FakeWorker.started).toBe(before + 1)
  expect(worker.posted).toHaveLength(0)

  worker.send({ kind: 'loaded' })
  await vi.waitFor(() => expect(worker.posted).toHaveLength(1))
  worker.send({ kind: 'reply', id: worker.posted[0]?.id ?? 0, ok: true, result: 'compiled' })

  await expect(compiling).resolves.toBe('compiled')
  expect(FakeWorker.started).toBe(before + 1)
})

// The early start changes when the engine is ready and nothing else: a load nobody waited for
// fails no call.
it('loads the engine afresh for the first call after a load that failed ahead of it', async () => {
  const client = await freshClient()
  const before = FakeWorker.started

  client.startEngine()
  FakeWorker.latest.send({ kind: 'load-failed', error: 'The engine did not load' })
  await Promise.resolve()

  const compiling = client.compilePolicy({} as CompileRequest)
  const worker = FakeWorker.latest

  expect(FakeWorker.started).toBe(before + 2)

  worker.send({ kind: 'loaded' })
  await vi.waitFor(() => expect(worker.posted).toHaveLength(1))
  worker.send({ kind: 'reply', id: worker.posted[0]?.id ?? 0, ok: true, result: 'compiled' })

  await expect(compiling).resolves.toBe('compiled')
})

it('starts a fresh worker for the first call after one that stopped before it loaded', async () => {
  const client = await freshClient()
  const before = FakeWorker.started

  client.startEngine()
  FakeWorker.latest.fail('The worker did not start')

  const compiling = client.compilePolicy({} as CompileRequest)
  const worker = FakeWorker.latest

  expect(FakeWorker.started).toBe(before + 2)

  worker.send({ kind: 'loaded' })
  await vi.waitFor(() => expect(worker.posted).toHaveLength(1))
  worker.send({ kind: 'reply', id: worker.posted[0]?.id ?? 0, ok: true, result: 'compiled' })

  await expect(compiling).resolves.toBe('compiled')
})
