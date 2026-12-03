import { isMiniscriptLoaded, loadMiniscript } from '@saffron/miniscript'
import { miniscriptModuleFile } from '../../config/miniscript'

let loading: Promise<void> | null = null

export async function ensureMiniscriptEngine(): Promise<void> {
  if (isMiniscriptLoaded()) return

  loading ??= fetchEngine().finally(() => {
    loading = null
  })

  await loading
}

async function fetchEngine(): Promise<void> {
  const response = await fetch(`/${miniscriptModuleFile}`)

  if (!response.ok) throw new Error(`The miniscript engine did not load (${response.status})`)

  loadMiniscript(await WebAssembly.compile(await response.arrayBuffer()))
}
