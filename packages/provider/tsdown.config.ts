import { defineConfig } from 'tsdown'

// The published package: the runtime pieces as ESM, and one declaration file with the workspace
// types inlined, so it needs no workspace package. TypeScript 7.0 declares files only under the
// build tsconfig's folder, so that tsconfig sits above the packages whose types it inlines.
export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'neutral',
  tsconfig: '../tsconfig.provider-build.json',
  dts: true,
  deps: { dts: { alwaysBundle: ['@saffron/miniscript', '@saffron/core'] } },
})
