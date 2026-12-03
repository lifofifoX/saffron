import { defineConfig } from 'vitest/config'

// Runs only through `pnpm test:ledger`, which starts Speculos first.
export default defineConfig({
  test: {
    include: ['test/**/*.speculos.ts'],
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
})
