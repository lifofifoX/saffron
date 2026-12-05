import {
  collectSignatures,
  compileWallet,
  deriveScripts,
  finalizePsbt,
  loadMiniscript,
  updatePsbt,
} from '@saffron/miniscript'
import moduleUrl from '@saffron/miniscript/engine.wasm?url'
import { textOf } from '../error-text'
import type { EngineCall, EngineMessage, EngineRequest } from './engine-messages'

const post = (message: EngineMessage) => self.postMessage(message)

// The module compiles as it arrives, which needs whatever serves it to call it application/wasm.
fetch(moduleUrl)
  .then(async (response) => {
    if (!response.ok) throw new Error(`Could not load the miniscript engine: ${response.status}`)

    loadMiniscript(await WebAssembly.compileStreaming(response))
    post({ kind: 'loaded' })
  })
  .catch((error: unknown) => {
    post({ kind: 'load-failed', error: textOf(error) })
  })

// The client sends calls only once the engine has loaded.
self.addEventListener('message', (event: MessageEvent<EngineRequest>) => {
  const { id } = event.data

  post({ kind: 'started', id })

  try {
    post({ kind: 'reply', id, ok: true, result: run(event.data) })
  } catch (error) {
    post({
      kind: 'reply',
      id,
      ok: false,
      error: textOf(error),
    })
  }
})

function run(call: EngineCall): unknown {
  switch (call.kind) {
    case 'compile':
      return compileWallet(call.request)
    case 'derive':
      return deriveScripts(call.request)
    case 'update':
      return updatePsbt(call.request)
    case 'collect':
      return collectSignatures(call.request)
    case 'finalize':
      return finalizePsbt(call.request)
  }
}
