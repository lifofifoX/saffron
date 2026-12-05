import { expect, test } from './fixtures'
import {
  approveIn,
  backUpNewMnemonic,
  expectFeeRate,
  expectNoAlert,
  goBack,
  popupSize,
  setPassword,
  showInscription,
} from './flows'
import { fund, inscribeText, inscriptionAddress, mine, randomTaprootAddress } from './regtest'

test('an inscription on a payment address can be locked and survives a max send', async ({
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
  const inscriptionId = inscribeText('Wrong lane', paymentAddress)

  fund(paymentAddress, '0.3')
  await page.reload()

  const inscription = await showInscription(page, inscriptionId)

  await expect(inscription).toContainText('Payment')
  await expect(page.getByTestId('protected-balance')).toHaveCount(0)

  await page.getByRole('tab', { name: 'Coins' }).click()
  await page
    .getByRole('list', { name: 'Coins' })
    .getByRole('listitem')
    .filter({ hasText: '#' })
    .click()
  await page.getByRole('dialog').getByRole('button', { name: 'Lock coin' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('protected-balance')).toHaveText('0.0001')

  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByLabel('Recipient').fill(randomTaprootAddress())
  await page.getByRole('button', { name: 'Max' }).click()
  await expectFeeRate(page)
  await page.getByRole('button', { name: /^Custom/ }).click()
  await expect(page.getByLabel('Custom fee rate in sat/vB')).toBeFocused()
  await page.getByLabel('Custom fee rate in sat/vB').fill('2')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Shift+ArrowUp')
  await expect(page.getByLabel('Custom fee rate in sat/vB')).toHaveValue('3.01')
  await page.getByRole('button', { name: 'Review' }).click()
  await approveIn(page, 'Confirm and send')
  await expectNoAlert(page, page.getByText('Bitcoin sent'))
  mine(1)
  await page.getByRole('button', { name: 'Done' }).click()
  await page.reload()
  await expect(page.getByTestId('available-balance')).toHaveText('0', { timeout: 20_000 })
  await expect(page.getByTestId('protected-balance')).toHaveText('0.0001')
  await page.getByRole('tab', { name: 'Inscriptions' }).click()
  await expect(inscription).toBeVisible()
})

test('moves an inscription off a payment address to the ordinals address', async ({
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

  const inscriptionId = inscribeText('Move me', paymentAddress)

  fund(paymentAddress, '0.1')
  await page.reload()

  const inscription = await showInscription(page, inscriptionId)

  await expect(inscription).toContainText('Payment')
  await inscription.click()
  await page.getByRole('button', { name: 'Move to protected address' }).click()
  await expect(page.getByLabel('Recipient')).toHaveValue(ordinalsAddress)
  await page.getByRole('button', { name: 'Review' }).click()
  await expect(page.getByTestId('review-recipient')).toHaveText(ordinalsAddress)
  await approveIn(page, 'Confirm and send')
  await expectNoAlert(page, page.getByText('Inscription sent'))
  mine(1)
  await expect
    .poll(() => inscriptionAddress(inscriptionId), { timeout: 20_000 })
    .toBe(ordinalsAddress)
  await page.getByRole('button', { name: 'Done' }).click()
  await page.reload()
  await expect(page.getByTestId('protected-balance')).toHaveText('0.0001', { timeout: 20_000 })
  // The sent screen's sync lists no inscription while the move waits for a block, so Home may have
  // left Inscriptions, and offers it again once a sync finds the inscription where it went.
  await expect(await showInscription(page, inscriptionId)).not.toContainText('Payment')
})
