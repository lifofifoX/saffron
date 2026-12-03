import { expect, test } from './fixtures'
import { backUpNewMnemonic, popupSize, setPassword } from './flows'
import { portalUrl } from './local-services'

// Chrome grants no permissions to extension origins, so a page on the local portal reads the
// clipboard Saffron writes.
test('a copied recovery phrase leaves the clipboard when Saffron locks', async ({
  context,
  page,
  extensionId,
}) => {
  await context.grantPermissions(['clipboard-read'], { origin: portalUrl })

  const reader = await context.newPage()

  await reader.goto(portalUrl)

  const clipboard = () => reader.evaluate(() => navigator.clipboard.readText())

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await page.getByRole('button', { name: 'Wallet 1' }).click()
  await page.getByRole('button', { name: 'Add wallet' }).click()
  await page.getByRole('button', { name: 'Create a new wallet' }).click()
  await page.getByRole('button', { name: 'Show phrase' }).click()

  const words = await page.getByTestId('mnemonic-word').allTextContents()

  await page.getByRole('button', { name: 'Copy phrase' }).click()
  await expect.poll(clipboard).toBe(words.join(' '))

  await page.keyboard.press('ControlOrMeta+L')
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible()
  await expect.poll(clipboard).toBe('')
})
