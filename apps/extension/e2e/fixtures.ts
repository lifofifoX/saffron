import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { type BrowserContext, test as base, chromium } from '@playwright/test'
import { defaultEndpoints } from '@saffron/chain'
import {
  collectionsApiUrl,
  marketEsploraUrl,
  marketOrdUrl,
  portalUrl,
  proxiedEsploraUrl,
  relayOrigin,
  selfHostedPortalUrl,
  testDappUrl,
} from './local-services'

export type Profile = {
  userDataDirectory: string
  context: BrowserContext
  extensionId: string
  quit: () => Promise<void> // like quitting Chrome: the profile stays for launchProfile
  close: () => Promise<void>
}

export const extensionPath = resolve(import.meta.dirname, '../.output/chrome-mv3-regtest')
const allowedOrigins = new Set([
  ...Object.values(defaultEndpoints.regtest).map((url) => new URL(url).origin),
  new URL(proxiedEsploraUrl).origin,
  marketEsploraUrl,
  marketOrdUrl,
  new URL(portalUrl).origin,
  relayOrigin,
  selfHostedPortalUrl,
  testDappUrl,
  collectionsApiUrl,
])
// Addresses that reach no host: the extension's files, and the sandbox page's images.
const localProtocols = new Set(['chrome-extension:', 'blob:'])
const extensionProtocol = 'chrome-extension:'
const pageErrorBinding = 'saffronPageError'

type ReportingWindow = Window & { [pageErrorBinding]?: (message: string) => void }

// A browser profile with Saffron loaded. Closing it fails the test if anything reached a host
// outside the regtest endpoints, the local portals and relay, the test dApp and the local
// collections API, or if a page of Saffron's raised an error nothing handled, which Chrome lists
// on its extensions page: a script's, a promise's rejection, or a resize whose handling resized
// what it watched.
export async function launchProfile(
  userDataDirectory = mkdtempSync(join(tmpdir(), 'saffron-e2e-')),
): Promise<Profile> {
  const context = await chromium.launchPersistentContext(userDataDirectory, {
    channel: 'chromium',
    viewport: null,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--remote-debugging-port=0',
    ],
  })
  const outsideHosts = new Set<string>()
  const pageErrors: string[] = []

  // Watched from the start: the profile is already running while what follows is set up.
  context.on('request', (request) => {
    const url = new URL(request.url())

    if (!localProtocols.has(url.protocol) && !allowedOrigins.has(url.origin)) {
      outsideHosts.add(url.origin)
    }
  })

  await context.exposeBinding(pageErrorBinding, ({ page }, message: string) => {
    pageErrors.push(`${new URL(page.url()).pathname}: ${message}`)
  })
  await context.addInitScript(
    ({ binding, protocol }) => {
      if (location.protocol !== protocol) return

      const report = (message: string) => (window as ReportingWindow)[binding]?.(message)

      window.addEventListener('error', (event) => report(event.message))
      window.addEventListener('unhandledrejection', (event) =>
        report(`Uncaught (in promise) ${String(event.reason)}`),
      )
    },
    { binding: pageErrorBinding, protocol: extensionProtocol } as const,
  )

  // Size the ordinary tabs' window once. Chrome gives each approval its own window and size.
  const [desktop] = context.pages()

  if (!desktop) throw new Error('The profile opened without a browser tab')

  const session = await context.newCDPSession(desktop)
  const { windowId } = await session.send('Browser.getWindowForTarget')

  await session.send('Browser.setContentsSize', { windowId, width: 1280, height: 720 })
  await session.detach()

  const expectCleanRun = () => {
    base.expect([...outsideHosts], 'hosts outside the configured endpoints').toEqual([])
    base.expect(pageErrors, "errors Saffron's pages raised").toEqual([])
  }

  const serviceWorker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))

  return {
    userDataDirectory,
    context,
    extensionId: new URL(serviceWorker.url()).host,
    quit: async () => {
      await context.close()
      expectCleanRun()
    },
    close: async () => {
      await context.close()
      rmSync(userDataDirectory, { recursive: true, force: true })
      expectCleanRun()
    },
  }
}

type ExtensionFixtures = {
  profile: Profile
  userDataDirectory: string
  context: BrowserContext
  extensionId: string
}

export const test = base.extend<ExtensionFixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires an object pattern here
  profile: async ({}, use) => {
    const profile = await launchProfile()

    await use(profile)
    await profile.close()
  },
  userDataDirectory: async ({ profile }, use) => {
    await use(profile.userDataDirectory)
  },
  context: async ({ profile }, use) => {
    await use(profile.context)
  },
  extensionId: async ({ profile }, use) => {
    await use(profile.extensionId)
  },
})

export const expect = test.expect
