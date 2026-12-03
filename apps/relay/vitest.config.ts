import { mkdirSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

// wrangler.jsonc serves the portal's build, and Wrangler won't start without its folder.
mkdirSync(new URL('../portal/dist', import.meta.url), { recursive: true })

export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
})
