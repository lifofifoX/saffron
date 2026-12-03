import * as engine from '@saffron/miniscript'

// The portal's engine client runs the engine in a Web Worker. Tests mock it with this module, which
// runs the same engine calls in process.

export class EngineUnavailableError extends Error {}

export async function compilePolicy(request: Parameters<typeof engine.compileWallet>[0]) {
  return engine.compileWallet(request)
}

export async function deriveAddresses(request: Parameters<typeof engine.deriveScripts>[0]) {
  return engine.deriveScripts(request)
}

export async function updatePsbt(request: Parameters<typeof engine.updatePsbt>[0]) {
  return engine.updatePsbt(request)
}

export async function collectSignatures(request: Parameters<typeof engine.collectSignatures>[0]) {
  return engine.collectSignatures(request)
}

export async function finalizePsbt(request: Parameters<typeof engine.finalizePsbt>[0]) {
  return engine.finalizePsbt(request)
}
