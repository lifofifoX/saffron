import type { BrowserContext, Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { backUpNewMnemonic, expectAllAvailable, goBack, popupSize, setPassword } from './flows'
import { fund, ordUrl } from './regtest'

const ordRequests = `${ordUrl}/**`

// The shared regtest stack keeps running; only this browser loses ord.
async function stopOrd(context: BrowserContext): Promise<void> {
  await context.route(ordRequests, (route) => route.abort('connectionrefused'))
}

function startOrd(context: BrowserContext): Promise<void> {
  return context.unroute(ordRequests)
}

async function expectOrdError(page: Page): Promise<void> {
  await expect(page.getByRole('alert', { name: 'Sync failed' })).toContainText(
    "can't reach the ord indexer",
    { timeout: 20_000 },
  )
}

async function tryAgain(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('alert', { name: 'Sync failed' })).toHaveCount(0, {
    timeout: 20_000,
  })
}

test('Home, Send and Receive show an ord outage and recover once ord is back', async ({
  context,
  page,
  extensionId,
}) => {
  test.setTimeout(120_000)

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)

  await test.step('create and fund a wallet', async () => {
    await backUpNewMnemonic(page)
    await setPassword(page)
    await page.getByRole('button', { name: 'Receive', exact: true }).click()
    fund((await page.getByTestId('receive-address').textContent()) ?? '', '0.1')
    await goBack(page)
    await expectAllAvailable(page, '0.1BTC', { timeout: 20_000 })
  })

  await test.step('Send', async () => {
    await stopOrd(context)
    await page.getByRole('button', { name: 'Send' }).click()
    await expectOrdError(page)
    await expect(page.getByLabel('Recipient')).toHaveCount(0)

    await startOrd(context)
    await tryAgain(page)
    await expect(page.getByLabel('Recipient')).toBeVisible()
  })

  await test.step('Home', async () => {
    await stopOrd(context)
    await goBack(page)
    await expectOrdError(page)
    await expect(page.getByTestId('total-balance')).toHaveCount(0)

    await startOrd(context)
    await tryAgain(page)
    await expectAllAvailable(page, '0.1BTC')
  })

  await test.step('Receive', async () => {
    await stopOrd(context)
    await page.getByRole('button', { name: 'Receive', exact: true }).click()
    await expectOrdError(page)
    await expect(page.getByTestId('receive-address')).toHaveCount(0)

    await startOrd(context)
    await tryAgain(page)
    await expect(page.getByTestId('receive-address')).toHaveText(/^bcrt1q/)
  })
})
