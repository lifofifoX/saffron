import { defineConfig } from 'vitest/config'
import { WxtVitest } from 'wxt/testing/vitest-plugin'
import { buildDefine } from './scripts/build-id.ts'

export default defineConfig({
  plugins: [WxtVitest()],
  define: buildDefine(),
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    // Some syncs walk thousands of addresses or coins, which takes seconds on a busy machine.
    testTimeout: 20_000,
  },
})
