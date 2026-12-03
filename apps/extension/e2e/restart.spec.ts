import { rmSync } from 'node:fs'
import { expect, launchProfile, test } from './fixtures'
import {
  backUpNewMnemonic,
  expectAllAvailable,
  goBack,
  password,
  popupSize,
  setPassword,
} from './flows'
import { fund } from './regtest'

test('shows the last balances as soon as it unlocks after Chrome restarts', async () => {
  const first = await launchProfile()

  try {
    const page = await first.context.newPage()

    await page.setViewportSize(popupSize)
    await page.goto(`chrome-extension://${first.extensionId}/popup.html`)
    await backUpNewMnemonic(page)
    await setPassword(page)
    await page.getByRole('button', { name: 'Receive' }).click()

    const address = (await page.getByTestId('receive-address').textContent()) ?? ''

    await goBack(page)
    fund(address, '0.25')
    await page.reload()
    await expectAllAvailable(page, '0.25BTC', { timeout: 20_000 })
    await first.quit()

    const second = await launchProfile(first.userDataDirectory)
    const restarted = await second.context.newPage()

    await restarted.setViewportSize(popupSize)
    await restarted.goto(`chrome-extension://${second.extensionId}/popup.html`)
    await restarted.getByLabel('Password').fill(password)
    // Records whether Home ever fell back to its first-sync placeholder.
    await restarted.evaluate(() => {
      const seen = { syncing: false }

      Object.assign(window, { seen })
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="syncing-placeholder"]')) seen.syncing = true
      }).observe(document.body, { childList: true, subtree: true })
    })
    await restarted.getByRole('button', { name: 'Unlock' }).click()
    await expectAllAvailable(restarted, '0.25BTC')
    expect(
      await restarted.evaluate(() => (window as unknown as { seen: { syncing: boolean } }).seen),
    ).toEqual({ syncing: false })
    await second.close()
  } finally {
    rmSync(first.userDataDirectory, { recursive: true, force: true })
  }
})
