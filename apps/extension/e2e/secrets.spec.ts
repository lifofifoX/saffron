import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { extensionTargets, heapSnapshot } from './devtools'
import { expect, test } from './fixtures'
import {
  backUpNewMnemonic,
  expectAllAvailable,
  goBack,
  password,
  popupSize,
  sendBitcoin,
  setPassword,
} from './flows'
import { fund, minerAddress } from './regtest'

async function fundAndSpend(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Receive' }).click()

  const address = (await page.getByTestId('receive-address').textContent()) ?? ''

  fund(address, '0.1')
  await goBack(page)
  await expectAllAvailable(page, '0.1BTC', { timeout: 20_000 })
  await sendBitcoin(page, minerAddress('bech32'), '0.01')

  return address
}

// The popup is never reloaded, so anything it kept since a secret was typed is still there.
test('no recovery phrase, private key or password stays in memory after use', async ({
  page,
  extensionId,
  userDataDirectory,
}) => {
  test.setTimeout(180_000)

  const privateKey = randomBytes(32).toString('hex')

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)

  const words = await test.step('create a wallet and spend from it', async () => {
    const backedUp = await backUpNewMnemonic(page)

    await setPassword(page)
    await fundAndSpend(page)

    return backedUp
  })

  const keyAddress = await test.step('import a private key and spend from it', async () => {
    await page.getByRole('button', { name: 'Wallet 1' }).click()
    await page.getByRole('button', { name: 'Add wallet' }).click()
    await page.getByRole('button', { name: 'Import private key' }).click()
    await page.getByLabel('Private key').fill(privateKey)
    await page.getByLabel('Wallet name').fill('Hot key')
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('button', { name: 'Hot key' })).toBeVisible({ timeout: 20_000 })

    return fundAndSpend(page)
  })

  await test.step('lock and unlock', async () => {
    await page.getByRole('button', { name: 'Lock' }).click()
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Unlock' }).click()
    await expect(page.getByTestId('total-balance')).toHaveText(/0\.08\d+/, { timeout: 20_000 })
  })

  await test.step('scan the popup and service worker heaps', async () => {
    const secrets = { 'recovery phrase': words.join(' '), 'private key': privateKey, password }
    const targets = await extensionTargets(userDataDirectory, extensionId)
    const leaks: string[] = []

    expect(targets.map((target) => target.type).sort()).toEqual(['page', 'service_worker'])

    for (const target of targets) {
      const heap = await heapSnapshot(target)

      expect(heap, `the ${target.type} heap lists the wallet's address`).toContain(keyAddress)

      for (const [name, value] of Object.entries(secrets)) {
        if (heap.includes(value)) leaks.push(`${target.type}: ${name}`)
      }
    }

    expect(leaks).toEqual([])
  })
})
