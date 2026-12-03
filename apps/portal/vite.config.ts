// Vite leaves the packages this file imports to Node, which loads a file as it is and follows no
// import that leaves out the file's extension, as the packages' sources do. So this file and
// content-security-policy.ts import from a package only an entry point that reaches none.

import preact from '@preact/preset-vite'
import { isTestBuild } from '@saffron/chain/build-mode'
import { ledgerAliases } from '@saffron/ledger/build-aliases'
import { relayPaths } from '@saffron/relay/paths'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { contentSecurityPolicy } from './content-security-policy.ts'

// The portal reaches the relay at its own origin. Locally its dev and preview servers pass the
// relay's paths on to the local relay, and Saffron opens the local portal at this address
// (apps/extension/src/config/portal.ts).
const localRelay = 'http://127.0.0.1:8787'
const localPortal = {
  host: '127.0.0.1',
  port: 5174,
  strictPort: true,
  proxy: Object.fromEntries(relayPaths.map((path) => [path, { target: localRelay, ws: true }])),
}

export default defineConfig(({ mode }) => ({
  plugins: [preact(), tailwindcss(), contentSecurityPolicy(mode)],
  resolve: { alias: ledgerAliases },
  worker: { format: 'es' },
  // A deploy uploads dist (apps/relay/wrangler.jsonc), and Playwright builds the portal for regtest
  // while one may run. So a build the tests run goes to a folder of its own, which their preview
  // and the relay's dev:worker:e2e serve.
  build: { outDir: isTestBuild(mode) ? 'dist-regtest' : 'dist' },
  server: localPortal,
  preview: localPortal,
}))
