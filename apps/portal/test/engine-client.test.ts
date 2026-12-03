import type { CompileRequest, PsbtRequest } from '@saffron/miniscript'
import { afterEach, expect, it, vi } from 'vitest'
import { compilePolicy, EngineUnavailableError, updatePsbt } from '../src/engine/engine-client'
import type { EngineMessage, EngineRequest } from '../src/engine/engine-messages'

class FakeWorker {
  static latest: FakeWorker
  listeners: ((event: { data: EngineMessage }) => void)[] = []
  posted: EngineRequest[] = []

  constructor() {
    FakeWorker.latest = this
  }

  addEventListener(type: string, listener: (event: { data: EngineMessage }) => void) {
    if (type === 'message') this.listeners.push(listener)
  }

  postMessage(request: EngineRequest) {
    this.posted.push(request)
  }

  terminate() {}

  send(data: EngineMessage) {
    for (const listener of this.listeners) listener({ data })
  }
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
