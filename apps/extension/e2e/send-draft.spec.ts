import { expect, test } from './fixtures'
import { backUpNewMnemonic, password, popupMemory, popupSize, setPassword } from './flows'

const recipient = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'

test('a Send draft survives the popup closing, and a lock clears it', async ({
  page,
  extensionId,
}) => {
  const popupUrl = `chrome-extension://${extensionId}/popup.html`

  await page.setViewportSize(popupSize)
  await page.goto(popupUrl)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByLabel('Recipient').fill(recipient)
  await page.getByLabel('Amount (BTC)').fill('0.001')
  await page.getByRole('button', { name: /^Fast/ }).click()

  await expect.poll(() => popupMemory(page)).toContain('"speed":"fast"')
  await page.goto(popupUrl)
  await expect(page.getByLabel('Recipient address')).toHaveValue(recipient)
  await expect(page.getByLabel('Amount (BTC)')).toHaveValue('0.001')
  await expect(page.getByRole('button', { name: /^Fast/ })).toHaveAttribute('aria-pressed', 'true')

  await page.keyboard.press('ControlOrMeta+L')
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('button', { name: 'Lock' })).toBeVisible()
  await page.goto(popupUrl)
  await expect(page.getByRole('button', { name: 'Lock' })).toBeVisible()
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByLabel('Recipient')).toHaveValue('')
})
