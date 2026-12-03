import { expect, test } from './fixtures'
import {
  approveIn,
  backUpNewMnemonic,
  expectNoAlert,
  goBack,
  openSettings,
  password,
  popupSize,
  sendBitcoin,
  setPassword,
  showInscription,
} from './flows'
import {
  fund,
  inscribeText,
  inscriptionAddress,
  mine,
  minerAddress,
  randomTaprootAddress,
  transactionExists,
} from './regtest'

test('creates a wallet, receives, sends bitcoin and sends an inscription', async ({
  page,
  extensionId,
}, testInfo) => {
  test.setTimeout(300_000)

  const popupUrl = `chrome-extension://${extensionId}/popup.html`

  await page.setViewportSize(popupSize)
  await page.goto(popupUrl)

  const words = await test.step('create a wallet', async () => {
    const backedUp = await backUpNewMnemonic(page)

    await setPassword(page)
    await expect(page.getByTestId('total-balance')).toHaveText(/^0\s*BTC$/, {
      timeout: 20_000,
    })

    return backedUp
  })

  const { paymentAddress, ordinalsAddress } =
    await test.step('show receive addresses', async () => {
      await page.getByRole('button', { name: 'Receive' }).click()

      const payment = await page.getByTestId('receive-address').textContent()

      await page.getByRole('tab', { name: 'Protected' }).click()

      const ordinals = await page.getByTestId('receive-address').textContent()

      expect(payment).toMatch(/^bcrt1q/)
      expect(ordinals).toMatch(/^bcrt1p/)
      await page.screenshot({ path: testInfo.outputPath('receive.png') })
      await goBack(page)

      return { paymentAddress: payment ?? '', ordinalsAddress: ordinals ?? '' }
    })

  const inscriptionId = await test.step('receive bitcoin and an inscription', async () => {
    fund(paymentAddress, '0.5')

    const inscribed = inscribeText('Hello from Saffron', ordinalsAddress)

    expect(inscribed).toMatch(/^[0-9a-f]{64}i\d+$/)
    await page.reload()
    await expect(page.getByTestId('available-balance')).toHaveText('0.5', { timeout: 20_000 })
    await expect(page.getByTestId('protected-balance')).toHaveText('0.0001')
    await showInscription(page, inscribed)
    await page.screenshot({ path: testInfo.outputPath('home-funded.png') })
    await page.getByRole('tab', { name: 'Activity' }).click()

    const received = page.getByRole('list', { name: 'Activity' }).getByRole('listitem')

    await expect(received.first()).toContainText('Received')
    await expect(received.first().getByTestId('activity-when')).toHaveText(/^(Now|\d+[mhd])$/)
    await page.screenshot({ path: testInfo.outputPath('activity.png'), animations: 'disabled' })
    await received.first().getByRole('button').click()

    const sheet = page.getByRole('dialog', { name: 'Received' })
    const cardTone = await page
      .getByRole('list', { name: 'Activity' })
      .evaluate((list) => getComputedStyle(list).backgroundColor)

    await expect(sheet, 'a tone apart from the cards under it').not.toHaveCSS(
      'background-color',
      cardTone,
    )
    await expect(sheet.getByText('Block', { exact: true })).toBeVisible()
    await expect(sheet.getByText('Confirmations', { exact: true })).toBeVisible()
    await expect(sheet.getByText('Time', { exact: true })).toBeVisible()
    await expect(sheet.getByText('Transaction', { exact: true })).toBeVisible()
    await expect(sheet.locator('dl'), 'no rule under the last fact').toHaveCSS(
      'border-bottom-width',
      '0px',
    )
    await expect(sheet.getByRole('button', { name: 'Copy transaction ID' })).toBeVisible()
    await page.screenshot({
      path: testInfo.outputPath('activity-sheet.png'),
      animations: 'disabled',
    })
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await page.getByRole('tab', { name: 'Inscriptions' }).click()

    return inscribed
  })

  await test.step('reset and restore from the recovery phrase', async () => {
    await openSettings(page)
    await page.getByRole('button', { name: 'Reset Saffron' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Reset' }).click()
    await page.getByRole('button', { name: 'Import recovery phrase' }).click()
    await page.getByLabel('Recovery phrase').fill(words.join(' '))
    await page.getByRole('button', { name: 'Continue' }).click()
    await setPassword(page)
    await expect(page.getByTestId('available-balance')).toHaveText('0.5', { timeout: 20_000 })
    await showInscription(page, inscriptionId)
  })

  await test.step('lock and unlock', async () => {
    await page.getByRole('button', { name: 'Lock' }).click()
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Unlock' }).click()
    await expect(page.getByTestId('available-balance')).toHaveText('0.5')
  })

  await test.step('send bitcoin', async () => {
    const txid = await sendBitcoin(page, minerAddress('bech32'), '0.1')

    expect(await transactionExists(txid)).toBe(true)
    mine(1)
    await page.reload()
    await expect(page.getByTestId('total-balance')).toHaveText(/0\.4\d+/, { timeout: 20_000 })
  })

  await test.step('send the inscription', async () => {
    const recipient = randomTaprootAddress()

    await page.getByTestId(`inscription-${inscriptionId}`).click()
    await page.getByRole('button', { name: 'Send inscription' }).click()
    await page.getByLabel('Recipient').fill(recipient)
    await page.getByRole('button', { name: 'Review' }).click()
    await expect(page.getByTestId('review-recipient')).toHaveText(recipient)
    await page.screenshot({ path: testInfo.outputPath('review-inscription.png') })
    await approveIn(page, 'Confirm and send')
    await expectNoAlert(page, page.getByText('Inscription sent'))
    mine(1)
    await expect.poll(() => inscriptionAddress(inscriptionId), { timeout: 20_000 }).toBe(recipient)
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(page.getByRole('tab', { name: 'Inscriptions' })).toHaveCount(0, {
      timeout: 20_000,
    })
    await expect(page.getByRole('tab', { name: 'Activity' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(page.getByTestId('protected-balance')).toHaveCount(0)
  })
})
