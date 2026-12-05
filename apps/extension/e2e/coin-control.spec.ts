import { expect, test } from './fixtures'
import {
  approveIn,
  backUpNewMnemonic,
  chooseCoins,
  expectAllAvailable,
  expectFeeRate,
  expectNoAlert,
  goBack,
  popupSize,
  scrollArea,
  scrollRequest,
  setPassword,
} from './flows'
import {
  fund,
  fundUnmined,
  inputAddresses,
  inscribeText,
  mine,
  minerAddress,
  outputValues,
  spentOutpoints,
  transactionExists,
} from './regtest'

const clear = 'rgba(0, 0, 0, 0)' // the computed fill of what has none

test('picks the coins of a send by hand, a protected one only after confirming it', async ({
  page,
  extensionId,
}) => {
  test.setTimeout(180_000)

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await page.getByRole('button', { name: 'Receive' }).click()

  const paymentAddress = (await page.getByTestId('receive-address').textContent()) ?? ''

  await page.getByRole('tab', { name: 'Protected' }).click()

  const ordinalsAddress = (await page.getByTestId('receive-address').textContent()) ?? ''

  await goBack(page)
  fund(paymentAddress, '0.3')
  fund(paymentAddress, '0.2')
  fund(ordinalsAddress, '0.01')
  await page.reload()
  await expect(page.getByTestId('available-balance')).toHaveText('0.5', { timeout: 20_000 })
  await expect(page.getByTestId('protected-balance')).toHaveText('0.01')

  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByLabel('Recipient').fill(minerAddress('bech32'))
  await page.getByLabel('Amount (BTC)').fill('0.205')
  await chooseCoins(page)

  const coins = page.getByRole('list', { name: 'Coins to spend' }).getByRole('listitem')

  await expect(coins).toHaveCount(2)
  await expect(coins.first()).toContainText('0.3')

  // The coins sit directly on the page's canvas, matching Home's Coins tab, and the sticky bar
  // above them takes the same canvas fill so scrolling rows don't peek through.
  const tones = await page
    .getByRole('tablist', { name: 'Coins to show' })
    .evaluate((tabList, none) => {
      const fill = (element: Element) => getComputedStyle(element).backgroundColor
      const bar = tabList.parentElement
      const pageFill = fill(document.body)

      return { bar: bar && fill(bar), page: pageFill, clear: bar && fill(bar) === none }
    }, clear)

  await expect(page.getByRole('list', { name: 'Coins to spend' })).toHaveCSS(
    'background-color',
    clear,
  )
  expect(tones.clear).toBe(false)
  expect(tones.bar).toBe(tones.page)

  // The bar over the list stays in view however far the list scrolls under it, at the top edge
  // of what scrolls, so no row shows above it. The side panel is as short as its window, and it
  // opens on the send the popup was on. At 320 px the wallet's header, the title and the footer
  // leave the bar its room and little more, so the first of two coins scrolls wholly under it.
  const shortPanel = { width: 320, height: 320 }

  await page.setViewportSize(shortPanel)
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`)
  await expect(coins).toHaveCount(2)

  // The coin amounts fit the picker even when the side panel is narrow.
  const right = (element: Element) => element.getBoundingClientRect().right
  const footerEdge = await page.getByRole('button', { name: 'Choose coins to use' }).evaluate(right)

  expect(await coins.first().getByTestId('coin-amount').evaluate(right)).toBeLessThanOrEqual(
    footerEdge + 1,
  )

  await page.setViewportSize({ ...shortPanel, width: 280 })
  const protectedGroup = page.getByRole('tab', { name: 'Protected 1' })
  const sortRight = await page.getByRole('button', { name: 'Sort coins' }).evaluate(right)
  expect(await protectedGroup.evaluate(right)).toBeLessThanOrEqual(sortRight + 1)

  await page.setViewportSize(shortPanel)
  await scrollRequest(page, 'end')

  const bar = page.getByRole('tab', { name: /^Available 2/ })
  const pinned = page.getByRole('tablist', { name: 'Coins to show' }).locator('..')
  const top = (element: Element) => element.getBoundingClientRect().top
  const bottom = (element: Element) => element.getBoundingClientRect().bottom

  expect(await coins.first().evaluate(bottom)).toBeLessThanOrEqual(await pinned.evaluate(bottom))
  await expect(bar).toBeInViewport()
  expect((await bar.evaluate(top)) - (await scrollArea(page).evaluate(top))).toBeLessThan(12)
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await expect(coins).toHaveCount(2)

  await coins.filter({ hasText: '0.2' }).getByRole('checkbox').check()
  await page.getByRole('tab', { name: 'Protected 1' }).click()
  await expect(coins).toHaveCount(1)
  await coins.filter({ hasText: 'Plain bitcoin' }).getByRole('checkbox').click()

  const sheet = page.getByRole('dialog', { name: 'Spend a protected coin?' })

  await expect(sheet).toContainText("It's on your protected address")
  await expect(sheet).toContainText('ord reports no inscriptions on it.')
  await sheet.getByRole('button', { name: 'Spend this coin' }).click()
  await expect(coins.filter({ hasText: 'Plain bitcoin' }).getByRole('checkbox')).toBeChecked()
  await expect(page.getByRole('tab', { name: 'Available 2 with picks' })).toBeVisible()
  await expect(page.getByText('Picked: 0.21')).toBeVisible()
  await page.screenshot({ path: 'test-results/send-coins-protected.png', animations: 'disabled' })
  await page.getByRole('button', { name: 'Use 2 coins' }).press('Enter')
  await expect(page.getByRole('button', { name: /^Coins.*2 coins selected/ })).toBeFocused()
  await expectFeeRate(page)
  await page.getByRole('button', { name: 'Review' }).click()
  await expect(page.getByText('2, picked by you')).toBeVisible()
  await approveIn(page, 'Confirm and send')
  await expectNoAlert(page, page.getByText('Bitcoin sent'))

  const txid = (await page.getByTestId('sent-txid').textContent()) ?? ''

  expect((await inputAddresses(txid)).sort()).toEqual([ordinalsAddress, paymentAddress].sort())
  mine(1)
  await page.getByRole('button', { name: 'Done' }).click()
  await page.reload()
  await expect(page.getByTestId('protected-balance')).toHaveCount(0, { timeout: 20_000 })
  await expectAllAvailable(page, /^0\.30/)
})

test('picks a pending coin only after confirming it, and Review says the send spends one', async ({
  page,
  extensionId,
}) => {
  test.setTimeout(180_000)

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await page.getByRole('button', { name: 'Receive' }).click()

  const paymentAddress = (await page.getByTestId('receive-address').textContent()) ?? ''

  await goBack(page)
  fund(paymentAddress, '0.3')

  const unmined = fundUnmined(paymentAddress, '0.2')

  await expect.poll(() => transactionExists(unmined), { timeout: 20_000 }).toBe(true)
  await page.reload()
  await expect(page.getByTestId('available-balance')).toHaveText('0.3', { timeout: 20_000 })
  await expect(page.getByTestId('pending-balance')).toHaveText('0.2')

  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByLabel('Recipient').fill(minerAddress('bech32'))
  await page.getByLabel('Amount (BTC)').fill('0.15')
  await chooseCoins(page)

  const coins = page.getByRole('list', { name: 'Coins to spend' }).getByRole('listitem')
  const pending = coins.filter({ hasText: 'Pending' })

  await expect(coins).toHaveCount(2)
  await pending.getByRole('checkbox').click()

  const sheet = page.getByRole('dialog', { name: 'Spend a pending coin?' })

  await expect(sheet).toContainText("It isn't confirmed yet, so ord can't say what it holds.")
  await page.screenshot({ path: 'test-results/send-coins-pending.png', animations: 'disabled' })
  await sheet.getByRole('button', { name: 'Spend this coin' }).click()
  await expect(pending.getByRole('checkbox')).toBeChecked()
  await expect(page.getByText('Picked: 0.2')).toBeVisible()
  await page.getByRole('button', { name: 'Use 1 coin' }).click()
  await expectFeeRate(page)
  await page.getByRole('button', { name: 'Review' }).click()
  await expect(page.getByText('1, picked by you')).toBeVisible()
  await expect(page.getByText('This send spends a pending coin.')).toBeVisible()
  await approveIn(page, 'Confirm and send')
  await expectNoAlert(page, page.getByText('Bitcoin sent'))

  const txid = (await page.getByTestId('sent-txid').textContent()) ?? ''

  expect((await spentOutpoints(txid)).map((outpoint) => outpoint.split(':')[0])).toEqual([unmined])
  mine(1)
  await page.getByRole('button', { name: 'Done' }).click()
  await page.reload()
  await expect(page.getByTestId('pending-balance')).toHaveCount(0, { timeout: 20_000 })
  await expectAllAvailable(page, /^0\.3[45]/)
})

test('shows what Max sends at the chosen rate, of the wallet and of the picks, and sends that', async ({
  page,
  extensionId,
}) => {
  test.setTimeout(180_000)

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await page.getByRole('button', { name: 'Receive' }).click()

  const paymentAddress = (await page.getByTestId('receive-address').textContent()) ?? ''

  await goBack(page)
  fund(paymentAddress, '0.3')
  fund(paymentAddress, '0.2')
  await page.reload()
  await expectAllAvailable(page, '0.5BTC', { timeout: 20_000 })

  await page.getByRole('button', { name: 'Send' }).click()

  await page.getByLabel('Recipient').fill(minerAddress('bech32'))

  const amount = page.getByLabel('Amount (BTC)')

  const max = page.getByRole('button', { name: 'Max' })

  await max.click()
  await expect(amount).toBeEditable()
  await expect(amount).toHaveValue(/^0\.4999/)
  await amount.fill('0.1')
  await expect(max).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Review' }).click()
  await expect(page.getByText('0.1BTC', { exact: true })).toBeVisible()
  await goBack(page)
  await expect(amount).toHaveValue('0.1')
  await max.click()
  await expect(amount).toHaveValue(/^0\.4999/)

  const atNormal = Number(await amount.inputValue())

  await page.getByRole('button', { name: /^Custom/ }).click()
  await page.getByLabel('Custom fee rate in sat/vB').fill('50')
  await page.getByLabel('Custom fee rate in sat/vB').press('Enter')
  await expect.poll(async () => Number(await amount.inputValue())).toBeLessThan(atNormal)
  await page.screenshot({ path: 'test-results/send-maximum.png', animations: 'disabled' })

  await chooseCoins(page)
  await expect(amount).toHaveCount(0)
  await page
    .getByRole('list', { name: 'Coins to spend' })
    .getByRole('listitem')
    .filter({ hasText: '0.2' })
    .getByRole('checkbox')
    .check()
  await page.getByRole('button', { name: 'Use 1 coin' }).click()
  await expect(amount).toHaveValue(/^0\.1999/)

  const shown = Number(await amount.inputValue())

  await page.screenshot({ path: 'test-results/send-maximum-picked.png', animations: 'disabled' })
  await page.getByRole('button', { name: 'Review' }).click()
  await approveIn(page, 'Confirm and send')
  await expectNoAlert(page, page.getByText('Bitcoin sent'))

  const txid = (await page.getByTestId('sent-txid').textContent()) ?? ''

  expect(await outputValues(txid)).toEqual([Math.round(shown * 100_000_000)])
  mine(1)
})

// The thumb of Home's switch, the first thing in its track, lies on the open tab.
function thumbOnOpenTab(tabList: HTMLElement): boolean {
  const thumb = (tabList.firstElementChild as HTMLElement).getBoundingClientRect()
  const open = (
    tabList.querySelector('[aria-selected="true"]') as HTMLElement
  ).getBoundingClientRect()

  return Math.abs(thumb.left - open.left) < 1 && Math.abs(thumb.right - open.right) < 1
}

test("lists payment coins first, opens one to lock and label it, and lists the ordinals address's apart", async ({
  page,
  extensionId,
}) => {
  test.setTimeout(180_000)

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await page.getByRole('button', { name: 'Receive' }).click()

  const paymentAddress = (await page.getByTestId('receive-address').textContent()) ?? ''

  await page.getByRole('tab', { name: 'Protected' }).click()

  const ordinalsAddress = (await page.getByTestId('receive-address').textContent()) ?? ''

  await goBack(page)
  fund(paymentAddress, '0.03')
  fund(paymentAddress, '0.0155')
  fund(paymentAddress, '0.004')
  fund(ordinalsAddress, '0.02')
  inscribeText('Stays put', ordinalsAddress)
  await page.reload()
  await expect(page.getByTestId('protected-balance')).toHaveText('0.0201', { timeout: 20_000 })

  // Home's tabs are a switch as wide as the balance's card: each is a third of that width, less
  // the track's edge and padding, 8 px in all. Its thumb slides to the open tab.
  const tabList = page.getByRole('tablist', { name: 'Wallet contents' })

  await expect(page.getByRole('tab', { name: 'Inscriptions' })).toBeVisible()

  const cardWidth = await page
    .getByRole('region', { name: 'Balance' })
    .evaluate((card) => card.getBoundingClientRect().width)
  const tabWidths = await page
    .getByRole('tab')
    .evaluateAll((tabs) => tabs.map((tab) => tab.getBoundingClientRect().width))

  expect(tabWidths).toHaveLength(3)

  for (const tabWidth of tabWidths) expect(tabWidth).toBeCloseTo((cardWidth - 8) / 3, 0)

  await expect.poll(() => tabList.evaluate(thumbOnOpenTab)).toBe(true)
  await page.getByRole('tab', { name: 'Coins' }).click()
  await expect.poll(() => tabList.evaluate(thumbOnOpenTab)).toBe(true)

  const coins = page.getByRole('list', { name: 'Coins' }).getByRole('listitem')
  const sheet = page.getByRole('dialog')

  await expect(coins).toHaveCount(3)
  await coins.filter({ hasText: '0.004' }).click()
  await sheet.getByRole('button', { name: 'Lock coin' }).click()
  await expect(sheet.getByRole('button', { name: 'Unlock coin' })).toBeVisible({ timeout: 20_000 })
  await sheet.getByRole('button', { name: 'Add label' }).click()
  await page.getByLabel('Coin label').fill('Cold storage')
  await page.keyboard.press('Enter')
  await expect(sheet).toContainText('Cold storage')
  await page.screenshot({ path: 'test-results/coin-sheet.png' })
  await page.keyboard.press('Escape')
  await expect(coins.filter({ hasText: 'Cold storage' })).toContainText('Locked')
  await page.screenshot({ path: 'test-results/coins-payment.png' })

  // Under the switch the coins' groups are words: the one that shows is set heavier, and the name
  // beside it stays where it was.
  const paymentCoins = page.getByRole('button', { name: 'Payment 3' })
  const protectedCoins = page.getByRole('button', { name: 'Protected 2' })
  const left = (element: Element) => element.getBoundingClientRect().left
  const protectedLeft = await protectedCoins.evaluate(left)

  await expect(paymentCoins).toHaveCSS('font-weight', '600')
  await protectedCoins.click()
  await expect(protectedCoins).toHaveCSS('font-weight', '600')
  await expect(paymentCoins).toHaveCSS('font-weight', '500')
  expect(await protectedCoins.evaluate(left)).toBe(protectedLeft)
  await expect(coins).toHaveCount(2)
  await expect(coins.filter({ hasText: 'Plain bitcoin' })).toHaveCount(1)
  await expect(coins.filter({ hasText: '#' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Sort coins' }).click()
  await page.getByRole('menuitem', { name: 'Largest' }).click()
  await expect(coins.first()).toContainText('Plain bitcoin')
  await page.screenshot({ path: 'test-results/coins-ordinals.png' })
})
