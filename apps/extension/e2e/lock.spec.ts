import { expect, test } from './fixtures'
import { backUpNewMnemonic, password, popupSize, setPassword } from './flows'

// The service worker's chrome API, which the end-to-end tests have no types for.
type WorkerScope = { chrome: { action: { getTitle(details: object): Promise<string> } } }

test('Cmd or Ctrl+L locks Saffron, and the toolbar shows whether it is locked', async ({
  context,
  page,
  extensionId,
}) => {
  const worker = context.serviceWorkers()[0]

  if (!worker) throw new Error('No service worker')

  const workerErrors: string[] = []
  const toolbarTitle = () =>
    worker.evaluate(() => (globalThis as unknown as WorkerScope).chrome.action.getTitle({}))

  worker.on('console', (message) => {
    if (message.type() === 'error') workerErrors.push(message.text())
  })
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await expect(page.getByRole('button', { name: 'Lock' })).toBeVisible()
  await expect.poll(toolbarTitle).toBe('Saffron')

  await page.keyboard.press('ControlOrMeta+L')
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible()
  await expect.poll(toolbarTitle).toBe('Saffron (locked)')

  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('button', { name: 'Lock' })).toBeVisible()
  await expect.poll(toolbarTitle).toBe('Saffron')
  expect(workerErrors).toEqual([])
})

// Any other extension can open this page in a window it places, so the two clicks that reach
// Reset from the unlock screen could be a page's lure, as the two of a double-click.
test('a Reset pressed as its sheet opens removes nothing', async ({ page, extensionId }) => {
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await expect(page.getByRole('button', { name: 'Lock' })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+L')
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible()

  await page.evaluate(async () => {
    const press = (name: string) => {
      const button = [...document.querySelectorAll('button')].find(
        (candidate) => candidate.textContent === name,
      )

      if (!button) throw new Error(`No ${name} to press`)

      button.click()
    }

    press('Forgot your password?')
    await new Promise((resolve) => requestAnimationFrame(resolve))
    press('Reset')
  })

  const sheet = page.getByRole('dialog')

  await expect(sheet.getByRole('button', { name: 'Reset' })).toBeEnabled()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('button', { name: 'Lock' })).toBeVisible()
})
