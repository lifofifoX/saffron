import { readFileSync } from 'node:fs'
import { loadMiniscript } from '@saffron/miniscript'

export function loadEngine(): void {
  loadMiniscript(
    readFileSync(
      new URL('../../../packages/miniscript/wasm/saffron_miniscript_bg.wasm', import.meta.url),
    ),
  )
}
