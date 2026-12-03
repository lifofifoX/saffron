import { readFileSync } from 'node:fs'
import { keyExpressionAt, mnemonicToSeed, networks } from '@saffron/core'
import { newWalletSecret, walletIdOf } from '../../portal/src/events/wallet-keys'
import { expect, test } from './fixtures'
import {
  backUpNewMnemonic,
  expectAllAvailable,
  goBack,
  openedBackup,
  popupSize,
  readMiniscriptKey,
  setPassword,
} from './flows'
import { portalUrl } from './local-services'
import { expectWalletPage } from './portal-flows'
import { coreAddresses, fund } from './regtest'

test('adds a miniscript wallet, backs it up, and receives to the addresses Bitcoin Core derives', async ({
  page,
  extensionId,
}) => {
  test.setTimeout(180_000)

  const cosigner = keyExpressionAt(
    await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, ''),
    "m/87'/1'/0'",
    networks.regtest,
  )

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await expect(page.getByRole('button', { name: 'Wallet 1' })).toBeVisible({ timeout: 20_000 })

  await test.step('the action list opens the signing portal for a new wallet or an invite', async () => {
    await page.getByRole('button', { name: 'Wallet 1' }).click()
    await page.getByRole('button', { name: 'Add miniscript wallet to Wallet 1' }).click()

    for (const name of [
      'Create wallet',
      'Join with invite',
      'Restore from chain',
      'Import a wallet',
      'Share a public key',
    ]) {
      await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
    }
    await expect(page.getByLabel('Descriptor or backup file')).toHaveCount(0)
    await expect(page.getByTestId('miniscript-key')).toHaveCount(0)

    const [create] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('button', { name: 'Create wallet' }).click(),
    ])

    await expect(create).toHaveURL(`${portalUrl}/new`)
    await create.close()

    await page.getByRole('button', { name: 'Join with invite' }).click()
    await expect(page.getByRole('button', { name: 'Open invite' })).toBeDisabled()

    const secret = newWalletSecret()

    await page.getByLabel('Join with portal invite link').fill(`${portalUrl}/#${secret}`)

    const [invited] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('button', { name: 'Open invite' }).click(),
    ])

    await expectWalletPage(invited, walletIdOf(secret))
    await invited.close()
    await goBack(page)
  })

  const ownKey = await test.step('add a timelocked recovery wallet under the seed', async () => {
    const ownKey = await readMiniscriptKey(page)

    expect(ownKey).toMatch(/^\[[0-9a-f]{8}\/87'\/1'\/0'\]tpub/)
    await page.getByRole('button', { name: 'Import a wallet' }).click()
    await page
      .getByLabel('Descriptor or backup file')
      .fill(`tr(${ownKey}/<0;1>/*,and_v(v:pk(${cosigner}/<0;1>/*),older(10)))`)
    await page.getByLabel('Wallet name').fill('Vault')
    await page.getByRole('button', { name: 'Review' }).click()

    // Whoever wrote the descriptor chose its keys, so Saffron shows the wallet before adding it.
    await expect(page.getByRole('heading', { name: 'Add Vault' })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('chose its keys and paths')).toBeVisible()
    await expect(page.getByTestId('review-key')).toHaveCount(2)
    await expect(page.getByTestId('approval-ordinals-address')).toBeVisible()
    await page.getByRole('button', { name: 'Add wallet' }).click()
    await expect(page.getByRole('button', { name: 'Vault' })).toBeVisible({ timeout: 20_000 })

    return ownKey
  })

  const descriptor = await test.step('download the backup before receiving', async () => {
    await page.getByRole('button', { name: 'Receive' }).click()
    await expect(page.getByTestId('receive-address')).toHaveCount(0)

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download backup' }).click(),
    ])
    const backup = openedBackup(await download.path(), cosigner)

    expect(download.suggestedFilename()).toMatch(/^saffron-vault-[a-z0-9]{8}\.txt$/)
    expect(readFileSync(await download.path(), 'utf8')).not.toContain('tpub')
    expect(backup).toMatchObject({ name: 'Vault', keyNames: ['Wallet1', ''] })
    expect(backup.descriptor).toContain(ownKey)
    await expect(page.getByTestId('receive-address')).toHaveCount(0)

    // A Save dialog can close the popup; the step to confirm the file must survive it.
    await page.reload()
    await page.getByRole('button', { name: 'Receive' }).click()
    await page.getByRole('button', { name: 'I saved it' }).click()

    return backup.descriptor
  })

  await test.step('show the addresses Bitcoin Core derives, and receive bitcoin', async () => {
    const [ordinals, payment] = coreAddresses(descriptor.replaceAll('/<0;1>/*', '/0/*'), 0, 1)

    await expect(page.getByTestId('receive-address')).toHaveText(payment ?? '', {
      timeout: 20_000,
    })
    await page.getByRole('tab', { name: 'Protected' }).click()
    await expect(page.getByTestId('receive-address')).toHaveText(ordinals ?? '')

    fund(payment ?? '', '0.3')
    await goBack(page)
    await expectAllAvailable(page, '0.3BTC', { timeout: 20_000 })
  })
})
