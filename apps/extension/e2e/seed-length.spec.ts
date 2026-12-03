import { expect, test } from './fixtures'
import { backUpNewMnemonic, popupSize, setPassword } from './flows'

test('creates a 24-word wallet and imports a 24-word phrase', async ({ page, extensionId }) => {
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)

  await backUpNewMnemonic(page, 24)
  await setPassword(page)
  await expect(page.getByTestId('total-balance')).toHaveText(/^0\s*BTC$/, {
    timeout: 20_000,
  })

  await page.getByRole('button', { name: 'Wallet 1' }).click()
  await page.getByRole('button', { name: 'Add wallet' }).click()
  await page.getByRole('button', { name: 'Import recovery phrase' }).click()
  await page.getByLabel('Recovery phrase').fill(`${'abandon '.repeat(23)}art`)
  await page.getByLabel('Wallet name').fill('Long phrase')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('button', { name: 'Long phrase' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('total-balance')).toContainText('BTC', { timeout: 20_000 })
})
