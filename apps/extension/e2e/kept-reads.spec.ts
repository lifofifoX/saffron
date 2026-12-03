import { sessionKeys } from '../src/shared/storage-keys'
import { stopServiceWorker } from './devtools'
import { expect, test } from './fixtures'
import { backUpNewMnemonic, expectAllAvailable, goBack, popupSize, setPassword } from './flows'
import { esploraUrl, fund } from './regtest'

// The service worker's chrome API, which the end-to-end tests have no types for.
type WorkerScope = {
  chrome: { storage: { session: { get(key: string): Promise<Record<string, unknown>> } } }
}

test("keeps each address's last read when Chrome stops the service worker", async ({
  context,
  page,
  extensionId,
  userDataDirectory,
}) => {
  const worker = context.serviceWorkers()[0]
  const asked: string[] = []

  if (!worker) throw new Error('No service worker')

  context.on('request', (request) => {
    asked.push(request.url())
  })
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await page.getByRole('button', { name: 'Receive' }).click()

  const address = (await page.getByTestId('receive-address').textContent()) ?? ''
  const statsUrl = `${esploraUrl}/address/${address}`

  await goBack(page)
  fund(address, '0.25')
  await page.reload()
  await expectAllAvailable(page, '0.25BTC', { timeout: 20_000 })
  expect(asked).toContain(`${statsUrl}/utxo`)
  expect(
    await worker.evaluate(
      async (key) =>
        typeof (await (globalThis as unknown as WorkerScope).chrome.storage.session.get(key))[key],
      sessionKeys.lastReads,
    ),
  ).toBe('string')

  await stopServiceWorker(context, page, { userDataDirectory, extensionId })

  const stopped = asked.length
  // The tip is read after the histories, so by then the sync would have asked for the coins.
  const syncedAfterStats = () => {
    const sinceStopped = asked.slice(stopped)
    const stats = sinceStopped.indexOf(statsUrl)

    return stats >= 0 && sinceStopped.slice(stats).some((url) => url.endsWith('/blocks'))
  }

  await page.reload()
  await expectAllAvailable(page, '0.25BTC')
  await expect.poll(syncedAfterStats, { timeout: 20_000 }).toBe(true)
  expect(asked.slice(stopped).filter((url) => url.startsWith(`${statsUrl}/`))).toEqual([])
})
