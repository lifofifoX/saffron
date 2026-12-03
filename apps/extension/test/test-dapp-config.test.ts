import { resolve } from 'node:path'
import { loadConfigFromFile } from 'vite'
import { describe, expect, it } from 'vitest'
import { testDappPort } from '../dev/test-dapp-port'

describe("the test dApp's Vite config", () => {
  // Vite's native loader hands the config to Node, and is to be its default. Node follows no
  // import that leaves out its file's extension.
  it('loads in Node as it is, with the port the tests open the dApp at', async () => {
    const loaded = await loadConfigFromFile(
      { command: 'serve', mode: 'development' },
      resolve(import.meta.dirname, '../dev/vite.config.ts'),
      undefined,
      'silent',
      undefined,
      'native',
    )

    expect(loaded?.config.server).toEqual({
      host: 'localhost',
      port: testDappPort,
      strictPort: true,
    })
  })
})
