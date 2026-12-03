import { expect, test } from './fixtures'
import { backUpNewMnemonic, goBack, openSettings, popupSize, setPassword } from './flows'
import { randomTaprootAddress } from './regtest'

test('chooses the saved Bitcoin address of a contact with both lanes', async ({
  page,
  extensionId,
}) => {
  const bitcoin = randomTaprootAddress()
  const protectedAddress = randomTaprootAddress()

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await openSettings(page)
  await page.getByRole('button', { name: /Address book/ }).click()
  await page.getByRole('button', { name: 'Add contact' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Mira')
  await page.getByLabel('Bitcoin address', { exact: true }).fill(bitcoin)
  await page.getByLabel('Protected address', { exact: true }).fill(protectedAddress)
  await page.getByRole('button', { name: 'Save contact' }).click()
  await expect(page.getByRole('list', { name: 'Saved contacts' })).toContainText('Mira')

  await goBack(page)
  await goBack(page)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByRole('button', { name: 'Choose contact' }).click()
  await page.getByRole('button', { name: /Mira/ }).click()
  await expect(page.getByLabel('Recipient address', { exact: true })).toHaveValue(bitcoin)
})
