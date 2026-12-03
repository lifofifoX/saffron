import { randomBytes } from 'node:crypto'
import { expect, test } from './fixtures'
import {
  backUpNewMnemonic,
  expectAllAvailable,
  goBack,
  popupSize,
  sendBitcoin,
  setPassword,
} from './flows'
import { fund, mine, minerAddress, transactionExists } from './regtest'

function centerY(element: Element): number {
  const { y, height } = element.getBoundingClientRect()
  return y + height / 2
}

test('imports a private key, spends from it, and switches between wallets', async ({
  page,
  extensionId,
}) => {
  test.setTimeout(180_000)

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)

  const address = await test.step('import a private key', async () => {
    await page.getByRole('button', { name: 'Import private key' }).click()
    await page.getByLabel('Private key').fill(randomBytes(32).toString('hex'))
    await page.getByLabel('Wallet name').fill('Hot key')
    await page.getByRole('button', { name: 'Continue' }).click()
    await setPassword(page)
    await expect(page.getByRole('button', { name: 'Hot key' })).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Receive' }).click()
    await expect(page.getByRole('heading', { name: 'Receive' })).toBeVisible()
    await expect(page.getByRole('tab')).toHaveCount(0)

    const single = (await page.getByTestId('receive-address').textContent()) ?? ''

    expect(single).toMatch(/^bcrt1p/)
    await goBack(page)

    return single
  })

  await test.step('receive and send from the single address', async () => {
    fund(address, '0.2')
    await page.reload()
    await expectAllAvailable(page, '0.2BTC', { timeout: 20_000 })

    const txid = await sendBitcoin(page, minerAddress('bech32'), '0.05')

    expect(await transactionExists(txid)).toBe(true)
    mine(1)
    await page.reload()
    await expect(page.getByTestId('total-balance')).toHaveText(/0\.14\d+/, { timeout: 20_000 })
  })

  const privateKeys = page.getByRole('list', { name: 'Private keys', exact: true })
  const hotKey = privateKeys.getByRole('button', { name: /^Hot key/ })
  async function checkPrivateKeyRow() {
    const shortAddress = hotKey.getByTitle(address, { exact: true })
    await expect(shortAddress).toBeVisible()
    expect(
      await shortAddress.evaluate((span) => {
        const text = document.createRange()
        text.selectNodeContents(span)
        return text.getClientRects().length
      }),
    ).toBe(1)
    const [totalY, optionsY] = await Promise.all([
      hotKey.getByTestId('wallet-total').evaluate(centerY),
      privateKeys.getByRole('button', { name: 'Options for Hot key' }).evaluate(centerY),
    ])
    expect(Math.abs(totalY - optionsY)).toBeLessThanOrEqual(2)
  }

  await test.step('add a second wallet and switch back', async () => {
    await page.getByRole('button', { name: 'Hot key' }).click()
    await page.getByRole('button', { name: 'Add wallet' }).click()
    await backUpNewMnemonic(page)
    await expect(page.getByRole('button', { name: 'Wallet 2' })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('total-balance')).toHaveText(/^0\s*BTC$/, { timeout: 20_000 })

    await page.getByRole('button', { name: 'Wallet 2' }).click()
    await checkPrivateKeyRow()
    await hotKey.click()
    await expect(page.getByTestId('total-balance')).toHaveText(/0\.14\d+/, { timeout: 20_000 })
  })

  await test.step('keep the address readable and the balance aligned in a narrow panel', async () => {
    await page.setViewportSize({ width: 260, height: popupSize.height })
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`)
    await page.getByRole('button', { name: 'Hot key', exact: true }).click()
    await checkPrivateKeyRow()
  })
})
