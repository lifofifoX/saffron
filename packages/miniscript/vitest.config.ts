import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['test/**/*.test.ts'] } },
      // Needs the shared regtest node: pnpm regtest:up
      { test: { name: 'core', include: ['regtest/**/*.test.ts'] } },
    ],
  },
})
