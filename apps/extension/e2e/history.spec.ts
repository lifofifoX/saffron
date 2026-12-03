import { expect, test } from './fixtures'
import { backUpNewMnemonic, goBack, popupSize, setPassword } from './flows'
import { portalUrl } from './local-services'
import { fund, fundUnmined, mine } from './regtest'

// A read of an address's older transactions, which only Load more asks for.
function isOlderPage(url: URL): boolean {
  return url.searchParams.has('max_txs')
}

test('lists the bitcoin addresses it gave out with what each holds, copies one from its row, and loads Activity back to the first transaction', async ({
  context,
  page,
  extensionId,
}, testInfo) => {
  test.setTimeout(300_000)

  // Chrome grants no permissions to extension origins, so a page on the local portal reads the
  // clipboard Saffron writes.
  await context.grantPermissions(['clipboard-read'], { origin: portalUrl })

  const reader = await context.newPage()

  await reader.goto(portalUrl)

  const clipboard = () => reader.evaluate(() => navigator.clipboard.readText())
  const shownAddress = page.getByTestId('receive-address')
  const place = page.getByTestId('payment-address-place')
  const rows = page.getByTestId('payment-address-row')

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await expect(page.getByTestId('total-balance')).toHaveText(/^0\s*BTC$/, {
    timeout: 20_000,
  })

  const first = await test.step('give out two addresses, and pay the first', async () => {
    await page.getByRole('button', { name: 'Receive', exact: true }).click()

    const address = (await shownAddress.textContent()) ?? ''

    await expect(place).toHaveText('Address 1 of 1')
    await page.getByRole('button', { name: 'New address' }).click()
    await expect(place).toHaveText('Address 2 of 2')
    fund(address, '0.25')
    await goBack(page)
    await page.reload()
    await expect(page.getByTestId('total-balance')).toHaveText(/^0\.25\s*BTC$/, {
      timeout: 20_000,
    })

    return address
  })

  await test.step('the page behind the opener lists both, and shows the used one again', async () => {
    await page.getByRole('button', { name: 'Receive', exact: true }).click()

    const second = (await shownAddress.textContent()) ?? ''

    expect(second).not.toBe(first)
    await place.click()
    await expect(page.getByRole('heading', { name: 'Bitcoin addresses' })).toBeVisible()
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText('1 coin')
    await expect(rows.nth(0).getByTestId('coin-amount')).toHaveText('0.25')
    await expect(rows.nth(0)).not.toContainText('Fresh')
    await expect(rows.nth(1)).toContainText('Fresh')
    await expect(rows.nth(1)).toContainText('Unused')
    await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true')
    await page.screenshot({ path: testInfo.outputPath('bitcoin-addresses.png') })

    // The mark at a row's end copies its address, and the page stays.
    await page.getByRole('button', { name: 'Copy address 1', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('bitcoin-address-copied.png') })
    await expect.poll(clipboard).toBe(first)
    await expect(page.getByRole('heading', { name: 'Bitcoin addresses' })).toBeVisible()
    await rows.nth(0).click()
    await expect(page.getByRole('heading', { name: 'Receive' })).toBeVisible()
    await expect(shownAddress).toHaveText(first)
    await expect(place).toHaveText('Address 1 of 2Used')
    await expect(page.getByTestId('used-address-note')).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('receive-used-address.png') })

    // The newest address shows again from its row, with no caution.
    await place.click()
    await rows.nth(1).click()
    await expect(shownAddress).toHaveText(second)
    await expect(page.getByTestId('used-address-note')).toHaveCount(0)
    await goBack(page)
  })

  await test.step('Activity loads the transactions under the newest fifty', async () => {
    // A sync reads an address's newest fifty transactions, so one more block of payments leaves
    // the oldest of them, and the first payment, for Load more.
    const blocks = 11
    const paymentsInBlock = 5

    for (let block = 0; block < blocks; block += 1) {
      for (let payment = 0; payment < paymentsInBlock; payment += 1) fundUnmined(first, '0.0001')

      mine()
    }

    const transactions = 1 + blocks * paymentsInBlock

    await page.reload()
    await expect(page.getByTestId('total-balance')).toHaveText(/^0\.2555\s*BTC$/, {
      timeout: 30_000,
    })
    await page.getByRole('tab', { name: 'Activity' }).click()

    const listed = page.getByRole('list', { name: 'Activity' }).getByRole('listitem')
    const loadMore = page.getByRole('button', { name: 'Load more' })

    await expect(loadMore).toBeVisible()
    expect(await listed.count()).toBeLessThan(transactions)

    // The button turns its ring for as long as the read takes, here until the page is let through.
    let letThrough = () => {}
    const held = new Promise<void>((resolve) => {
      letThrough = resolve
    })

    await context.route(isOlderPage, async (route) => {
      await held
      await route.continue()
    })
    await loadMore.click()
    await expect(loadMore).toHaveAttribute('aria-busy', 'true')
    await expect(loadMore).toBeDisabled()
    await page.screenshot({ path: testInfo.outputPath('activity-loading.png') })
    letThrough()
    await expect(listed).toHaveCount(transactions, { timeout: 30_000 })
    await context.unroute(isOlderPage)
    await expect(loadMore).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('activity-loaded.png') })
  })
})
