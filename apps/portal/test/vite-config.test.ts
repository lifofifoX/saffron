import { resolve } from 'node:path'
import { relayPaths } from '@saffron/relay/paths'
import { loadConfigFromFile } from 'vite'
import { describe, expect, it } from 'vitest'

describe("the portal's Vite config", () => {
  // Vite's native loader hands the config to Node, and is to be its default. Node follows no
  // import that leaves out its file's extension, in the config or in a package's file it imports.
  it("loads in Node as it is, with the relay's paths passed on to the local relay", async () => {
    const loaded = await loadConfigFromFile(
      { command: 'serve', mode: 'development' },
      resolve(import.meta.dirname, '../vite.config.ts'),
      undefined,
      'silent',
      undefined,
      'native',
    )

    expect(Object.keys(loaded?.config.server?.proxy ?? {})).toEqual([...relayPaths])
  })
})
