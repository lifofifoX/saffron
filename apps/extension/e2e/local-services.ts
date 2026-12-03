import { localFakesPort } from '../../api/test/fakes'
import { testDappPort } from '../dev/test-dapp-port'
import { localCollectionsApiUrl } from '../src/config/collections'
import { localPortalUrl } from '../src/config/portal'

// The local portal and relay the portal test runs against. playwright.config.ts starts both.
export const portalUrl = localPortalUrl
export const relayPort = 8787
export const relayOrigin = `http://127.0.0.1:${relayPort}`

// A portal of one's own: the relay's Worker serving the tests' build of the portal (pnpm --filter
// @saffron/relay dev:worker:e2e), on another origin than Saffron's portal.
export const selfHostedPortalUrl = 'http://127.0.0.1:8788'

// The test dApp (dev/test-dapp.html), served by Vite on a local host Saffron answers.
export const testDappUrl = `http://localhost:${testDappPort}`
export const testDappPage = `${testDappUrl}/test-dapp.html`

// The collections API for regtest (pnpm --filter @saffron/api dev), and the fake curated list and
// market it reads (pnpm --filter @saffron/api dev:fakes), which take what they serve from
// PUT /control.
export const collectionsApiUrl = localCollectionsApiUrl
export const collectionsApiPort = Number(new URL(collectionsApiUrl).port)
export const collectionFakesPort = localFakesPort
export const collectionFakesControlUrl = `http://127.0.0.1:${localFakesPort}/control`

// Esplora through a proxy on another port, a custom server on a host the manifest already grants.
export const proxiedEsploraUrl = 'http://127.0.0.1:3092'
