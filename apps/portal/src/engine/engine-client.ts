import type {
  CollectedSignatures,
  CollectRequest,
  CompileRequest,
  DerivedScript,
  DeriveRequest,
  FinalizedTransaction,
  FinalizeRequest,
  PsbtRequest,
  WalletAnalysis,
} from '@saffron/miniscript'
import type { EngineCall, EngineMessage, EngineRequest } from './engine-messages'

type Waiting = {
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | undefined
  limited: boolean
}

type EngineWorker = { worker: Worker; loaded: Promise<void> }

// Some policies take the compiler a very long time, so a compile that runs too long stops the
// worker. The next call starts a fresh one. The limit counts from when the worker starts the
// call, so neither loading the engine nor waiting behind other calls counts toward it. Other
// calls have no limit: the wallet's limits and the size nodes relay bound their work.
const timeLimitMilliseconds = 20_000
const tooLongMessage = 'The miniscript engine took too long on this policy. Try a simpler one.'
const stoppedMessage = 'The miniscript engine stopped. Try again.'

// The engine itself failing, as against the engine refusing what it was asked: it didn't load, it
// crashed, or it was stopped under this call by another that ran too long. A caller that reads a
// refusal as an answer must not read this as one.
export class EngineUnavailableError extends Error {}

const waiting = new Map<number, Waiting>()
const cacheCapacity = 64
const compiledPolicies = new Map<string, Promise<WalletAnalysis>>()
const derivedScripts = new Map<string, Promise<DerivedScript[]>>()
let current: EngineWorker | null = null
let nextId = 1

function cachedCall<Result>(
  cache: Map<string, Promise<Result>>,
  key: string,
  load: () => Promise<Result>,
): Promise<Result> {
  const existing = cache.get(key)

  if (existing) {
    cache.delete(key)
    cache.set(key, existing)
    return existing
  }

  const pending = load().catch((error: unknown) => {
    if (cache.get(key) === pending) cache.delete(key)
    throw error
  })

  if (cache.size >= cacheCapacity) {
    const oldest = cache.keys().next().value

    if (oldest !== undefined) cache.delete(oldest)
  }

  cache.set(key, pending)

  return pending
}

export function compilePolicy(request: CompileRequest): Promise<WalletAnalysis> {
  const key = JSON.stringify([request.network, request.context, request.text, request.keys])

  return cachedCall(compiledPolicies, key, () => callEngine({ kind: 'compile', request }))
}

export function deriveAddresses(request: DeriveRequest): Promise<DerivedScript[]> {
  const key = JSON.stringify([request.network, request.descriptor, request.chain, request.indexes])

  return cachedCall(derivedScripts, key, () => callEngine({ kind: 'derive', request }))
}

export function updatePsbt(request: PsbtRequest): Promise<string> {
  return callEngine({ kind: 'update', request })
}

export function collectSignatures(request: CollectRequest): Promise<CollectedSignatures> {
  return callEngine({ kind: 'collect', request })
}

export function finalizePsbt(request: FinalizeRequest): Promise<FinalizedTransaction> {
  return callEngine({ kind: 'finalize', request })
}

// Starts the worker and its load of the engine ahead of the first call, which then waits only for
// what is left of the load. A load that fails with no call waiting is dropped with its worker, and
// the first call loads the engine as it would have with no early start.
export function startEngine(): void {
  engineWorker()
}

async function callEngine<Result>(call: EngineCall): Promise<Result> {
  const engine = engineWorker()

  await engine.loaded

  if (current !== engine) throw new EngineUnavailableError(stoppedMessage)

  const id = nextId++
  const request: EngineRequest = { ...call, id }

  return new Promise<Result>((resolve, reject) => {
    waiting.set(id, {
      resolve: (result) => resolve(result as Result),
      reject,
      timer: undefined,
      limited: call.kind === 'compile',
    })
    engine.worker.postMessage(request)
  })
}

function engineWorker(): EngineWorker {
  if (current) return current

  const worker = new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' })
  const loaded = new Promise<void>((resolve, reject) => {
    worker.addEventListener('message', (event: MessageEvent<EngineMessage>) => {
      const message = event.data

      if (message.kind === 'loaded') return resolve()
      if (message.kind === 'load-failed') return reject(new EngineUnavailableError(message.error))

      const call = waiting.get(message.id)

      if (!call) return
      if (message.kind === 'started') {
        if (call.limited) {
          call.timer = setTimeout(
            () => stopWorker(new Error(tooLongMessage), call),
            timeLimitMilliseconds,
          )
        }

        return
      }

      waiting.delete(message.id)
      clearTimeout(call.timer)

      if (message.ok) call.resolve(message.result)
      else call.reject(new Error(message.error))
    })
    worker.addEventListener('error', (event) => {
      const error = new EngineUnavailableError(event.message || 'The miniscript engine stopped')

      reject(error)
      stopWorker(error)
    })
  })

  current = { worker, loaded }
  loaded.catch(() => {
    worker.terminate()

    if (current?.worker === worker) {
      current = null
      compiledPolicies.clear()
      derivedScripts.clear()
    }
  })

  return current
}

// The error goes to the call that stopped the worker, or to every call when none did.
function stopWorker(error: Error, stopping?: Waiting): void {
  current?.worker.terminate()
  current = null
  compiledPolicies.clear()
  derivedScripts.clear()

  for (const call of waiting.values()) {
    clearTimeout(call.timer)
    call.reject(stopping && call !== stopping ? new EngineUnavailableError(stoppedMessage) : error)
  }

  waiting.clear()
}
