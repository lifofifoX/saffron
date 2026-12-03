import type { Page } from '@playwright/test'
import { keyExpressionAt, mnemonicToSeed, networks } from '@saffron/core'
import { expect, test } from './fixtures'
import {
  addMiniscriptWallet,
  expectAllAvailable,
  expectFeeRate,
  goBack,
  password,
  pickAddressOption,
  popupSize,
  setPassword,
  showInscription,
} from './flows'
import { fund, inscribeText, minerAddress } from './regtest'

// Walks the popup's main screens in each theme and saves a picture of each, to review the design.

for (const theme of ['light', 'dark'] as const) {
  test(`captures the popup's main screens in ${theme} mode`, async ({
    page,
    extensionId,
  }, testInfo) => {
    test.setTimeout(180_000)

    let shot = 0
    // A sheet still rising is caught on its way up, so each picture waits for what moves to settle.
    const capture = async (name: string, target: Page = page) => {
      shot += 1
      await target.evaluate(() =>
        Promise.allSettled(
          document
            .getAnimations()
            .filter((animation) =>
              Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity),
            )
            .map((animation) => animation.finished),
        ),
      )
      await target.screenshot({
        path: testInfo.outputPath(`${String(shot).padStart(2, '0')}-${name}.png`),
        animations: 'disabled',
      })
    }

    await page.setViewportSize(popupSize)
    await page.goto(`chrome-extension://${extensionId}/popup.html`)
    await page.evaluate((choice) => localStorage.setItem('theme', choice), theme)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible()
    await capture('welcome')

    await page.getByRole('button', { name: 'Create a new wallet' }).click()
    await page.getByRole('button', { name: '12 words' }).click()
    await expect(page.getByTestId('mnemonic-word')).toHaveCount(12)
    await capture('phrase-hidden')
    await page.getByRole('button', { name: 'Show phrase' }).click()
    await capture('phrase')

    const words = await page.getByTestId('mnemonic-word').allTextContents()

    await page.getByLabel('I wrote these words down').check()
    await page.getByRole('button', { name: 'Continue' }).click()

    const wordLabels = page.locator('label', { hasText: /^Word #\d+$/ })

    await expect(wordLabels.first()).toBeVisible()
    await capture('confirm-phrase')

    for (const label of await wordLabels.allTextContents()) {
      await page
        .getByLabel(label, { exact: true })
        .fill(words[Number(label.replace('Word #', '')) - 1] ?? '')
    }

    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByLabel('Confirm password')).toBeVisible()
    await capture('set-password')
    await setPassword(page)
    await expect(page.getByTestId('total-balance')).toBeVisible({ timeout: 20_000 })

    await page.getByRole('button', { name: 'Receive' }).click()
    await expect(page.getByTestId('receive-address')).toBeVisible()
    await capture('receive')
    await page.getByRole('button', { name: 'Copy address' }).click()
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
    await capture('receive-copied')

    const paymentAddress = (await page.getByTestId('receive-address').textContent()) ?? ''

    await page.getByRole('tab', { name: 'Protected' }).click()
    await expect(page.getByTestId('receive-address')).not.toHaveText(paymentAddress)
    await capture('receive-protected')

    const ordinalsAddress = (await page.getByTestId('receive-address').textContent()) ?? ''
    const place = page.getByTestId('protected-address-place')
    const rows = page.getByTestId('protected-address-row')

    await place.click()
    await page.getByRole('button', { name: 'New address' }).click()
    await expect(place).toContainText('Address 2 of 2')
    await capture('receive-protected-added')
    await place.click()
    await expect(rows).toHaveCount(2)
    await capture('protected-addresses')
    await page.getByRole('button', { name: 'Options for address 2' }).click()
    await capture('protected-address-options')
    await page.keyboard.press('Escape')
    await rows.nth(0).click()
    await expect(place).toContainText('Primary')
    await capture('receive-protected-primary')
    await place.click()
    await pickAddressOption(page, 2, 'Remove')
    await expect(rows).toHaveCount(1)
    await goBack(page)
    await expect(page.getByTestId('receive-address')).toHaveText(ordinalsAddress)

    await goBack(page)
    fund(paymentAddress, '0.5')
    await page.reload()
    await expectAllAvailable(page, '0.5BTC', { timeout: 20_000 })
    await expect(page.getByRole('tab', { name: 'Inscriptions' })).toHaveCount(0)
    await capture('home')
    await page.getByRole('button', { name: 'Copy address' }).click()
    await expect(
      page.getByRole('menu', { name: 'Copy address' }).getByRole('menuitem'),
    ).toHaveCount(2)
    await capture('home-copy-menu')
    await page.keyboard.press('Escape')

    const inscriptionId = inscribeText('Saffron screens', ordinalsAddress)

    await page.reload()
    const inscription = await showInscription(page, inscriptionId)

    await expect(inscription.frameLocator('iframe').locator('p')).toHaveText('Saffron screens')
    await capture('home-inscriptions')
    await inscription.click()
    await page.getByRole('button', { name: 'Send inscription' }).click()
    await expect(page.getByLabel('Recipient address')).toBeFocused()
    await expectFeeRate(page)
    await capture('send-inscription')
    await goBack(page)
    await goBack(page)
    await page.getByRole('tab', { name: 'Coins' }).click()
    await capture('home-coins')
    await page.getByRole('list', { name: 'Coins' }).getByRole('button').first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await capture('coin-sheet')
    await page.getByRole('dialog').getByRole('button', { name: 'Add label' }).click()
    await expect(page.getByLabel('Coin label')).toBeFocused()
    await capture('coin-label')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')

    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByLabel('Recipient')).toBeFocused()
    await capture('send-empty')
    await page.getByLabel('Recipient').fill(minerAddress('bech32'))
    await page.getByLabel('Amount (BTC)').fill('0.1')
    await expectFeeRate(page)
    await capture('send')
    await page.getByRole('button', { name: /^Custom/ }).click()
    await capture('send-fee')
    await page.getByRole('textbox', { name: 'Custom fee rate in sat/vB' }).press('Escape')
    await page.getByRole('button', { name: /^Coins/ }).click()
    await capture('send-coins')
    await goBack(page)
    await page.getByRole('button', { name: 'Review' }).click()
    await expect(page.getByTestId('review-recipient')).toBeVisible()
    await expect(page.locator('dt', { hasText: /^Inputs$/ })).toBeVisible()
    await expect(page.locator('dt', { hasText: /^Change$/ })).toBeVisible()
    await capture('review')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('heading', { name: 'Send bitcoin' })).toBeVisible()
    await goBack(page)

    await page.getByRole('button', { name: 'More', exact: true }).click()
    await expect(page.getByRole('menu', { name: 'More' })).toBeVisible()
    await capture('home-menu')
    await page.getByRole('menuitem', { name: 'Settings' }).click()
    await capture('settings')
    await page.getByRole('combobox', { name: 'Auto-lock after' }).click()
    await capture('settings-auto-lock')
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: popupSize.width, height: 2_000 })
    await capture('settings-full')
    await page.setViewportSize(popupSize)
    await page.getByRole('button', { name: 'Back', exact: true }).click()

    await page.getByRole('button', { name: 'Wallet 1' }).click()
    await capture('wallets')
    await page.getByRole('button', { name: 'Add miniscript wallet to Wallet 1' }).click()
    await capture('add-miniscript')
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByRole('button', { name: 'Back', exact: true }).click()

    const cosigner = keyExpressionAt(
      await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, ''),
      "m/87'/1'/0'",
      networks.regtest,
    )

    await addMiniscriptWallet(
      page,
      { active: 'Wallet 1', parent: 'Wallet 1', name: 'Shared savings' },
      (ownKey) => `tr(${ownKey}/<0;1>/*,and_v(v:pk(${cosigner}/<0;1>/*),older(10)))`,
    )
    await page.getByRole('button', { name: 'Shared savings' }).click()
    await capture('wallets-nested')
    await page.getByRole('button', { name: 'Options for Shared savings' }).click()
    await expect(page.getByRole('menu')).toBeVisible()
    await capture('wallet-menu')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Options for Wallet 1' }).click()
    await capture('wallet-menu-seed')
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    await expect(page.getByLabel('Wallet name')).toBeFocused()
    await capture('wallet-rename')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Options for Wallet 1' }).click()
    await page.getByRole('menuitem', { name: 'Show recovery phrase' }).click()
    await expect(page.getByLabel('Password')).toBeFocused()
    await capture('recovery-phrase-confirm')
    await page.getByLabel('Password').fill(`${password}!`)
    await page.getByRole('button', { name: 'Show phrase' }).click()
    await expect(page.getByText('Incorrect password')).toBeVisible()
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Show phrase' }).click()
    await expect(page.getByTestId('mnemonic-word')).toHaveText(words)
    await capture('recovery-phrase')
  })
}
