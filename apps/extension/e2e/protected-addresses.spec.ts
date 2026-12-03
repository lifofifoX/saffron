import { expect, test } from './fixtures'
import {
  approveIn,
  backUpNewMnemonic,
  expectNoAlert,
  goBack,
  openSettings,
  pickAddressOption,
  popupSize,
  setPassword,
  showInscription,
} from './flows'
import { portalUrl } from './local-services'
import { fund, inscribeText, inscriptionAddress, mine, randomTaprootAddress } from './regtest'

test('adds a protected address, makes it the primary, copies addresses from the header, and restores what it holds', async ({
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
  const place = page.getByTestId('protected-address-place')
  const rows = page.getByTestId('protected-address-row')

  const popupUrl = `chrome-extension://${extensionId}/popup.html`

  await page.setViewportSize(popupSize)
  await page.goto(popupUrl)

  const words = await backUpNewMnemonic(page)

  await setPassword(page)
  await expect(page.getByTestId('total-balance')).toHaveText(/^0\s*BTC$/, {
    timeout: 20_000,
  })

  const { first, added } =
    await test.step('add a protected address and pick between them', async () => {
      await page.getByRole('button', { name: 'Receive', exact: true }).click()
      await page.getByRole('tab', { name: 'Protected' }).click()

      const firstAddress = (await shownAddress.textContent()) ?? ''

      // Receive only hands over an address: what manages the list is on the page behind the opener.
      await expect(place).toHaveText('Address 1 of 1')
      await expect(page.getByRole('button', { name: 'New address' })).toHaveCount(0)
      await place.click()
      await expect(page.getByRole('heading', { name: 'Protected addresses' })).toBeVisible()
      await page.getByRole('button', { name: 'New address' }).click()
      await expect(place).toContainText('Address 2 of 2')

      const addedAddress = (await shownAddress.textContent()) ?? ''

      expect(firstAddress).toMatch(/^bcrt1p/)
      expect(addedAddress).toMatch(/^bcrt1p/)
      expect(addedAddress).not.toBe(firstAddress)
      await page.screenshot({
        path: testInfo.outputPath('receive-protected.png'),
        animations: 'disabled',
      })

      // The button that copied says so itself, with no line under it.
      await page.getByRole('button', { name: 'Copy address' }).click()
      await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
      await page.screenshot({
        path: testInfo.outputPath('receive-copied.png'),
        animations: 'disabled',
      })
      await expect(page.getByText('ends in')).toHaveCount(0)
      await expect.poll(clipboard).toBe(addedAddress)

      // The first stays the primary until another is made it, and it can't be removed.
      await place.click()
      await expect(rows).toHaveCount(2)
      await expect(rows.nth(0)).toContainText('Primary')
      await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true')
      await expect(rows.nth(1)).toContainText('Empty')
      await page.screenshot({
        path: testInfo.outputPath('protected-addresses.png'),
        animations: 'disabled',
      })

      // The mark before a row's menu copies its address, and the page stays.
      await page.getByRole('button', { name: 'Copy address 1', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
      await expect.poll(clipboard).toBe(firstAddress)
      await expect(page.getByRole('heading', { name: 'Protected addresses' })).toBeVisible()

      const firstOptions = page.getByRole('menu', { name: 'Options for address 1' })

      await page.getByRole('button', { name: 'Options for address 1' }).click()
      await expect(firstOptions.getByRole('menuitem', { name: 'Make primary' })).toBeDisabled()
      await expect(firstOptions.getByRole('menuitem', { name: 'Remove' })).toBeDisabled()
      await expect(firstOptions).toContainText('The first address stays')
      await page.screenshot({
        path: testInfo.outputPath('protected-address-options.png'),
        animations: 'disabled',
      })
      await page.keyboard.press('Escape')
      await expect(firstOptions).toBeHidden()
      await rows.nth(0).click()
      await expect(shownAddress).toHaveText(firstAddress)
      await expect(place).toContainText('Address 1 of 2')
      await expect(place).toContainText('Primary')

      // Removing the added one leaves the first alone, and New address brings it back.
      await place.click()
      await pickAddressOption(page, 2, 'Remove')
      await expect(rows).toHaveCount(1)
      await page.getByRole('button', { name: 'New address' }).click()
      await expect(shownAddress).toHaveText(addedAddress)
      await goBack(page)

      return { first: firstAddress, added: addedAddress }
    })

  const paymentAddress = await test.step('copy addresses from the header', async () => {
    const menu = page.getByRole('menu', { name: 'Copy address' })
    const narrow = { width: 280, height: popupSize.height }

    // In a narrow side panel the menu still fits, and every row still ends in its address's end.
    await page.setViewportSize(narrow)
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`)
    await page.getByRole('button', { name: 'Copy address' }).click()
    await expect(menu.getByRole('menuitem')).toHaveCount(2)

    const narrowBox = await menu.boundingBox()

    expect(narrowBox?.x).toBeGreaterThanOrEqual(0)
    expect((narrowBox?.x ?? 0) + (narrowBox?.width ?? 0)).toBeLessThanOrEqual(narrow.width)
    await expect(menu.getByRole('menuitem', { name: 'Copy protected address' })).toContainText(
      first.slice(-8),
    )
    await expect(page.getByRole('button', { name: 'More' })).toBeInViewport({ ratio: 1 })
    await page.screenshot({
      path: testInfo.outputPath('header-copy-menu-narrow.png'),
      animations: 'disabled',
    })
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await page.setViewportSize(popupSize)
    await page.goto(popupUrl)

    // A mouse over the button opens the menu, a click there leaves it open, and it closes once
    // the mouse has left both the button and the menu.
    await page.getByRole('button', { name: 'Copy address' }).hover()
    await expect(menu.getByRole('menuitem')).toHaveCount(2)
    await page.getByRole('button', { name: 'Copy address' }).click()
    await menu.getByRole('menuitem', { name: 'Copy Bitcoin address' }).hover()
    await page.getByRole('button', { name: 'Copy address' }).hover()
    await expect(menu).toBeVisible()
    await page.mouse.move(8, popupSize.height - 8)
    await expect(menu).toBeHidden()

    await page.getByRole('button', { name: 'Copy address' }).click()
    await expect(menu.getByRole('menuitem')).toHaveCount(2)

    const box = await menu.boundingBox()

    expect(box?.x).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(popupSize.width)
    await page.screenshot({
      path: testInfo.outputPath('header-copy-menu.png'),
      animations: 'disabled',
    })

    // A copied row replies, and the menu closes by itself a moment later.
    await menu.getByRole('menuitem', { name: 'Copy protected address' }).click()
    await expect.poll(clipboard).toBe(first)
    await expect(menu).toBeHidden()

    await page.getByRole('button', { name: 'Copy address' }).click()
    await menu.getByRole('menuitem', { name: 'Copy Bitcoin address' }).click()
    await expect.poll(clipboard).toMatch(/^bcrt1q/)
    await expect(menu).toBeHidden()

    const payment = await clipboard()

    await page.getByRole('button', { name: 'Receive', exact: true }).click()
    await expect(shownAddress).toHaveText(payment)
    await goBack(page)

    return payment
  })

  const inscriptionId = await test.step('receive an inscription at the added address', async () => {
    fund(paymentAddress, '0.01')

    const inscribed = inscribeText('At the second protected address', added)

    await page.reload()
    await expect(page.getByTestId('protected-balance')).toHaveText('0.0001', { timeout: 20_000 })

    return inscribed
  })

  await test.step('list it once every address is listed, or its address is the primary', async () => {
    const tile = page.getByTestId(`inscription-${inscriptionId}`)
    const elsewhere = page.getByTestId('inscriptions-elsewhere')

    await page.getByRole('tab', { name: 'Inscriptions' }).click()
    await expect(page.getByText('Nothing on your primary protected address.')).toBeVisible()
    await expect(elsewhere).toContainText('1 more on your other protected addresses')
    await expect(tile).toHaveCount(0)
    await page.screenshot({
      path: testInfo.outputPath('inscriptions-elsewhere.png'),
      animations: 'disabled',
    })

    await openSettings(page)
    await page.getByRole('button', { name: 'All addresses' }).click()
    await page.screenshot({
      path: testInfo.outputPath('settings-inscriptions.png'),
      animations: 'disabled',
    })
    await goBack(page)
    await expect(tile).toBeVisible()
    await expect(elsewhere).toHaveCount(0)

    await openSettings(page)
    await page.getByRole('button', { name: 'Primary address' }).click()
    await goBack(page)
    await expect(tile).toHaveCount(0)

    await page.getByRole('button', { name: 'Receive', exact: true }).click()
    await page.getByRole('tab', { name: 'Protected' }).click()
    await place.click()
    await expect(rows.nth(1)).toContainText('1 inscription')
    await pickAddressOption(page, 2, 'Make primary')
    await expect(rows.nth(1)).toContainText('Primary')
    await page.screenshot({
      path: testInfo.outputPath('protected-addresses-primary.png'),
      animations: 'disabled',
    })
    await rows.nth(1).click()
    await expect(shownAddress).toHaveText(added)
    await expect(place).toContainText('Primary')
    await page.screenshot({
      path: testInfo.outputPath('receive-protected-primary.png'),
      animations: 'disabled',
    })
    await goBack(page)
    await expect(tile).toBeVisible()
    await expect(elsewhere).toHaveCount(0)
  })

  await test.step('restore from the recovery phrase, which finds the added address', async () => {
    await openSettings(page)
    await page.getByRole('button', { name: 'Reset Saffron' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Reset' }).click()
    await page.getByRole('button', { name: 'Import recovery phrase' }).click()
    await page.getByLabel('Recovery phrase').fill(words.join(' '))
    await page.getByRole('button', { name: 'Continue' }).click()
    await setPassword(page)
    await expect(page.getByTestId('protected-balance')).toHaveText('0.0001', { timeout: 20_000 })

    // The first address is the primary again, so the inscription is on another one. The page of
    // protected addresses lists the paid one, which can't be removed and can be made the primary.
    await page.getByRole('tab', { name: 'Inscriptions' }).click()
    await expect(page.getByTestId('inscriptions-elsewhere')).toContainText('1 more')
    await page.getByRole('button', { name: 'Receive', exact: true }).click()
    await page.getByRole('tab', { name: 'Protected' }).click()
    await expect(shownAddress).toHaveText(first)
    await expect(place).toContainText('Address 1 of 2')
    await expect(place).toContainText('Primary')
    await place.click()

    const paidOptions = page.getByRole('menu', { name: 'Options for address 2' })

    await page.getByRole('button', { name: 'Options for address 2' }).click()
    await expect(paidOptions.getByRole('menuitem', { name: 'Remove' })).toBeDisabled()
    await expect(paidOptions).toContainText('Already used')
    await paidOptions.getByRole('menuitem', { name: 'Make primary' }).click()
    await expect(rows.nth(1)).toContainText('Primary')
    await rows.nth(1).click()
    await expect(shownAddress).toHaveText(added)
    await goBack(page)
  })

  await test.step('send the inscription from the added address', async () => {
    const recipient = randomTaprootAddress()

    await showInscription(page, inscriptionId)
    await page.getByTestId(`inscription-${inscriptionId}`).click()
    await page.getByRole('button', { name: 'Send inscription' }).click()
    await page.getByLabel('Recipient').fill(recipient)
    await page.getByRole('button', { name: 'Review' }).click()
    await expect(page.getByTestId('review-recipient')).toHaveText(recipient)
    await approveIn(page, 'Confirm and send')
    await expectNoAlert(page, page.getByText('Inscription sent'))
    mine(1)
    await expect.poll(() => inscriptionAddress(inscriptionId), { timeout: 20_000 }).toBe(recipient)
  })
})
