import { createHash } from 'node:crypto'
import { keyExpressionAt, mnemonicToSeed, networks } from '@saffron/core'
import { expect, test } from './fixtures'
import {
  addMiniscriptWallet,
  approveIn,
  backUpNewMnemonic,
  chooseCoins,
  expectAllAvailable,
  expectFeeRate,
  expectNoAlert,
  goBack,
  popupSize,
  setPassword,
  showInscription,
  shownFacts,
} from './flows'
import { expectWalletPage, signInWithSaffron, walletIdOfPage } from './portal-flows'
import {
  coreAddresses,
  fund,
  inscribeText,
  inscriptionAddress,
  mine,
  minerAddress,
  randomTaprootAddress,
  transactionExists,
} from './regtest'

test('spends miniscript wallets alone: the key path, an inscription, a refresh, a timelocked leaf and a hash lock', async ({
  page,
  extensionId,
}, testInfo) => {
  test.setTimeout(240_000)

  const cosigner = keyExpressionAt(
    await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, ''),
    "m/87'/1'/0'",
    networks.regtest,
  )
  const firstAddresses = (descriptor: string) =>
    coreAddresses(descriptor.replaceAll('/<0;1>/*', '/0/*'), 0, 1)

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await expect(page.getByRole('button', { name: 'Wallet 1' })).toBeVisible({ timeout: 20_000 })

  const vault = await test.step('add a vault the seed spends by its key path', () =>
    addMiniscriptWallet(
      page,
      { active: 'Wallet 1', parent: 'Wallet 1', name: 'Vault' },
      (ownKey) => `tr(${ownKey}/<0;1>/*,and_v(v:pk(${cosigner}/<0;1>/*),older(10)))`,
    ))

  const inscriptionId = await test.step('receive bitcoin and an inscription', async () => {
    const [ordinals, payment] = firstAddresses(vault)

    fund(payment ?? '', '0.3')

    const inscribed = inscribeText('Hello from the vault', ordinals ?? '')

    await page.reload()
    await expect(page.getByTestId('available-balance')).toHaveText('0.3', { timeout: 20_000 })
    await showInscription(page, inscribed)

    return inscribed
  })

  await test.step('send bitcoin along the key path', async () => {
    const minerRecipient = minerAddress('bech32')

    await page.getByRole('button', { name: 'Send' }).click()
    await page.getByLabel('Recipient').fill(minerRecipient)
    await expect(
      page.getByRole('button', { name: /^Your key 0\.3 Any time ready/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    await page.getByLabel('Amount (BTC)').fill('0.1')
    await expectFeeRate(page)
    await page.screenshot({
      path: testInfo.outputPath('send-paths.png'),
      fullPage: true,
      animations: 'disabled',
    })
    await chooseCoins(page)
    await goBack(page)
    await page.getByRole('button', { name: 'Review' }).click()
    await expect(page.getByTestId('review-recipient')).toHaveText(minerRecipient)
    await expect(shownFacts(page)).toContainText('Spend withYour key')
    await page.screenshot({
      path: testInfo.outputPath('review-miniscript.png'),
      animations: 'disabled',
    })
    await approveIn(page, 'Confirm and send')
    await expectNoAlert(page, page.getByText('Bitcoin sent'))

    const txid = (await page.getByTestId('sent-txid').textContent()) ?? ''

    expect(await transactionExists(txid)).toBe(true)
    await page.getByRole('button', { name: 'Done' }).click()
    mine(1)
  })

  await test.step('send the inscription from the vault', async () => {
    const recipient = randomTaprootAddress()

    await page.reload()
    await showInscription(page, inscriptionId)
    await page.getByTestId(`inscription-${inscriptionId}`).click()
    await page.getByRole('button', { name: 'Send inscription' }).click()
    await page.getByLabel('Recipient').fill(recipient)
    await expectFeeRate(page)
    await page.getByRole('button', { name: 'Review' }).click()
    await approveIn(page, 'Confirm and send')
    await expectNoAlert(page, page.getByText('Inscription sent'))
    mine(1)
    await expect.poll(() => inscriptionAddress(inscriptionId), { timeout: 20_000 }).toBe(recipient)
    await page.getByRole('button', { name: 'Done' }).click()
  })

  await test.step('refresh the coins the cosigner could move in 10 blocks', async () => {
    // The two sends before it took change addresses 0 and 1.
    const [nextChange] = coreAddresses(vault.replaceAll('/<0;1>/*', '/1/*'), 2, 2)

    // A 10-block lock warns in its last block, a tenth of it.
    mine(8)
    await page.reload()
    await expect(page.getByTestId('refresh-notice')).toContainText(
      /can (already )?move along another spend path/,
      { timeout: 20_000 },
    )
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.getByTestId('refresh-amount')).toContainText('back to this wallet')
    await expect(page.getByRole('button', { name: /^Your key 0\.19/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(page.getByRole('button', { name: /^Normal/ })).toContainText('sat/vB')
    await page.getByRole('button', { name: 'Review' }).click()
    await expect(page.getByTestId('review-recipient')).toHaveText(nextChange ?? '')
    await expect(shownFacts(page)).toContainText('Spend withYour key')
    await page.screenshot({
      path: testInfo.outputPath('review-refresh.png'),
      animations: 'disabled',
    })
    await approveIn(page, 'Confirm and send')
    await expectNoAlert(page, page.getByText('Bitcoin sent'))

    const txid = (await page.getByTestId('sent-txid').textContent()) ?? ''

    expect(await transactionExists(txid)).toBe(true)
    await page.getByRole('button', { name: 'Done' }).click()
    mine(1)
  })

  const delayed = await test.step('add a wallet whose key waits 10 blocks', () =>
    addMiniscriptWallet(
      page,
      { active: 'Vault', parent: 'Wallet 1', name: 'Delayed' },
      (ownKey) => `tr(${cosigner}/<0;1>/*,and_v(v:pk(${ownKey}/<0;1>/*),older(10)))`,
    ))

  const recipient = minerAddress('bech32m')
  const reviewSend = async (amount: string) => {
    await page.getByRole('button', { name: 'Send' }).click()
    await page.getByLabel('Recipient').fill(recipient)
    await page.getByLabel('Amount (BTC)').fill(amount)
    await expectFeeRate(page)
    await page.getByRole('button', { name: 'Review' }).click()
  }

  await test.step('refuse to spend before the timelock', async () => {
    const [, payment] = firstAddresses(delayed)

    fund(payment ?? '', '0.2')
    await page.reload()
    await expectAllAvailable(page, '0.2BTC', { timeout: 20_000 })
    await reviewSend('0.1')
    await expect(page.getByText(/0\.2 BTC waiting/)).toBeVisible()
    await expect(page.getByRole('alert')).toContainText('Insufficient funds')
    await goBack(page)
  })

  await test.step('spend along the leaf once the coin has 10 confirmations', async () => {
    mine(9)
    await page.reload()
    await reviewSend('0.1')
    await expect(page.getByTestId('review-recipient')).toHaveText(recipient)
    await expect(shownFacts(page)).toContainText('Spend withYour key, after 10 blocks per coin')
    await page.screenshot({
      path: testInfo.outputPath('review-timelocked.png'),
      animations: 'disabled',
    })
    await approveIn(page, 'Confirm and send')
    await expectNoAlert(page, page.getByText('Bitcoin sent'))

    const txid = (await page.getByTestId('sent-txid').textContent()) ?? ''

    expect(await transactionExists(txid)).toBe(true)
    await page.getByRole('button', { name: 'Done' }).click()
  })

  const secret = '5a'.repeat(32)
  const hashLocked = await test.step('add a wallet whose key also needs a secret', () =>
    addMiniscriptWallet(
      page,
      { active: 'Delayed', parent: 'Wallet 1', name: 'Hash lock' },
      (ownKey) =>
        `tr(${cosigner}/<0;1>/*,and_v(v:pk(${ownKey}/<0;1>/*),sha256(${createHash('sha256').update(Buffer.from(secret, 'hex')).digest('hex')})))`,
    ))

  await test.step('refuse a wrong secret, then spend with the right one', async () => {
    const [, payment] = firstAddresses(hashLocked)

    fund(payment ?? '', '0.2')
    mine(1)
    await page.reload()
    await expectAllAvailable(page, '0.2BTC', { timeout: 20_000 })
    await page.getByRole('button', { name: 'Send' }).click()
    await page.getByLabel('Recipient').fill(recipient)
    await expect(page.getByRole('button', { name: /^Your key, with a secret/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.getByLabel('Amount (BTC)').fill('0.1')
    await page.getByLabel(/^Secret for sha256\(/).fill('5b'.repeat(32))
    await expectFeeRate(page)
    await page.getByRole('button', { name: 'Review' }).click()
    await expect(page.getByRole('alert')).toContainText(
      "A secret doesn't match any hash lock on this path",
    )
    await page.getByLabel(/^Secret for sha256\(/).fill(secret)
    await page.screenshot({ path: testInfo.outputPath('send-secret.png'), animations: 'disabled' })
    await page.getByRole('button', { name: 'Review' }).click()
    await expect(shownFacts(page)).toContainText('Spend withYour key, with a secret')
    await approveIn(page, 'Confirm and send')
    await expectNoAlert(page, page.getByText('Bitcoin sent'))

    const txid = (await page.getByTestId('sent-txid').textContent()) ?? ''

    expect(await transactionExists(txid)).toBe(true)
  })

  await test.step('a wallet added from its descriptor opens in the portal, and Saffron keeps its invite link', async () => {
    await page.getByRole('button', { name: 'Done' }).click()
    await page.getByRole('button', { name: 'Wallet details' }).click()

    const [portal] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('button', { name: 'Share in portal' }).click(),
    ])

    await signInWithSaffron(portal)
    await expect(portal.getByRole('heading', { name: 'Hash lock' })).toBeVisible({
      timeout: 20_000,
    })
    expect(new URL(portal.url()).search).toBe('')
    await portal.screenshot({
      path: testInfo.outputPath('portal-opened-from-saffron.png'),
      fullPage: true,
      animations: 'disabled',
    })

    // Details reads the wallet as it opens, so it opens again to show the link Saffron keeps now.
    await expect(async () => {
      await page.reload()
      await page.getByRole('button', { name: 'Wallet details' }).click()
      await expect(page.getByRole('button', { name: 'Open in portal' })).toBeVisible({
        timeout: 2_000,
      })
    }).toPass({ timeout: 20_000 })

    const [again] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('button', { name: 'Open in portal' }).click(),
    ])

    await expectWalletPage(again, walletIdOfPage(portal))
    await page.screenshot({
      path: testInfo.outputPath('details-open-in-portal.png'),
      animations: 'disabled',
    })
  })
})
