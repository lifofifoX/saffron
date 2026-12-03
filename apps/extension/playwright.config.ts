import { defineConfig } from '@playwright/test'
import {
  collectionFakesPort,
  collectionsApiPort,
  portalUrl,
  relayPort,
  selfHostedPortalUrl,
  testDappPage,
} from './e2e/local-services'

const reuseExistingServer = !process.env.CI

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    trace: 'retain-on-failure',
  },
  // The portal tests need a local relay, the portal built for regtest, and the relay's Worker
  // serving that build as a portal of one's own; the provider tests need the test dApp; and the
  // collections test needs the local collections API with the fake list and market it reads.
  webServer: [
    {
      command: 'pnpm --filter @saffron/relay dev',
      port: relayPort,
      reuseExistingServer,
      timeout: 60_000,
      env: { WRANGLER_SEND_METRICS: 'false' },
    },
    {
      command:
        'pnpm --filter @saffron/portal build:e2e && pnpm --filter @saffron/portal preview:e2e',
      url: portalUrl,
      reuseExistingServer,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @saffron/relay dev:worker:e2e',
      url: selfHostedPortalUrl,
      reuseExistingServer,
      timeout: 60_000,
      env: { WRANGLER_SEND_METRICS: 'false' },
    },
    {
      command: 'pnpm dapp',
      url: testDappPage,
      reuseExistingServer,
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter @saffron/api dev:fakes',
      port: collectionFakesPort,
      reuseExistingServer,
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter @saffron/api dev',
      port: collectionsApiPort,
      reuseExistingServer,
      timeout: 60_000,
      env: { WRANGLER_SEND_METRICS: 'false' },
    },
  ],
})
