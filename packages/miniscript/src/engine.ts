import { chainIndex } from '@saffron/core'
import {
  analyze,
  checkSecrets as check,
  collectSignatures as collect,
  compile,
  derive,
  dropInstance,
  finalize,
  signingHashes as hashes,
  initSync,
  updatePsbt as updateInputs,
} from '../wasm/saffron_miniscript.js'
import { refusePrivateKeys } from './private-keys'
import type {
  CollectedSignatures,
  CollectRequest,
  CompileRequest,
  DerivedScript,
  DeriveRequest,
  FinalizedTransaction,
  FinalizeRequest,
  MiniscriptNetwork,
  PsbtRequest,
  SecretsRequest,
  SigningHashes,
  WalletAnalysis,
} from './types'

let engineModule: WebAssembly.Module | null = null

// Callers fetch the module's bytes their own way: the service worker from the extension, tests from disk.
export function loadMiniscript(module: BufferSource | WebAssembly.Module): void {
  if (engineModule) return

  const compiled = module instanceof WebAssembly.Module ? module : new WebAssembly.Module(module)

  initSync({ module: compiled })
  engineModule = compiled
}

export function isMiniscriptLoaded(): boolean {
  return engineModule !== null
}

export function analyzeWallet(descriptor: string, network: MiniscriptNetwork): WalletAnalysis {
  refusePrivateKeys(descriptor)

  return call(analyze, { descriptor, network })
}

export function compileWallet(request: CompileRequest): WalletAnalysis {
  refusePrivateKeys(request.text, ...request.keys)

  return call(compile, request)
}

export function deriveScripts(request: DeriveRequest): DerivedScript[] {
  return call(derive, { ...request, chain: chainIndex(request.chain) })
}

// Fills each input with the fields its spend path needs. The transaction must already carry the
// path's sequence and lock time, and every input's previous output.
export function updatePsbt(request: PsbtRequest): string {
  return call(updateInputs, toEngineRequest(request))
}

// The digest each input's signatures commit to on the path, for a signer that holds the keys. The
// transaction must carry the path's sequence and lock time, and every input's previous output.
export function signingHashes(request: PsbtRequest): SigningHashes {
  return call(hashes, toEngineRequest(request))
}

// Signatures from signed PSBTs and raw ones, kept only when they verify against the request's own
// PSBT and come from the path's signers on the chosen leaf. One that doesn't verify throws; an
// event that doesn't is only left out.
export function collectSignatures(request: CollectRequest): CollectedSignatures {
  return call(collect, toEngineRequest(request))
}

// Throws unless the secrets open exactly the path's hash locks, one each.
export function checkSecrets(request: SecretsRequest): void {
  call(check, request)
}

// Keeps only signatures from the path's signers and only the path's secrets, then finalizes and
// checks every input.
export function finalizePsbt(request: FinalizeRequest): FinalizedTransaction {
  return call(finalize, toEngineRequest(request))
}

function toEngineRequest<Request extends PsbtRequest>(request: Request) {
  return {
    ...request,
    inputs: request.inputs.map((input) => ({ ...input, chain: chainIndex(input.chain) })),
  }
}

function call<Response>(engineFunction: (json: string) => string, request: unknown): Response {
  if (!engineModule) throw new Error('The miniscript engine is not loaded')

  // Makes an instance only when the last call dropped it.
  initSync({ module: engineModule })

  try {
    return JSON.parse(engineFunction(JSON.stringify(request))) as Response
  } catch (error) {
    // Anything but a refusal (a trap, a stack that ran out) stopped the engine mid-call and left
    // its memory that way, so the call still fails and the next one gets a new instance.
    if (!isEngineRefusal(error)) dropInstance()

    throw error
  }
}

// The engine refuses with a plain Error, which wasm-bindgen's glue makes from its message.
export function isEngineRefusal(error: unknown): boolean {
  return error instanceof Error && error.constructor === Error
}
