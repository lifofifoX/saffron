import { createMnemonic, keyExpressionAt, mnemonicToSeed, networks } from '@saffron/core'
import { expect, test } from './fixtures'
import { approveIn, readMiniscriptKey } from './flows'
import { portalUrl } from './local-services'
import { approvalFor, openSection, startSaffron } from './portal-flows'
import { fund, mine } from './regtest'

test.use({ actionTimeout: 20_000, navigationTimeout: 20_000 })

test('the portal backs a wallet up on chain, and its seed restores it from there in Saffron', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(240_000)

  // A new cosigner each run, so the index never fills a key's tag.
  const cosigner = keyExpressionAt(
    await mnemonicToSeed(createMnemonic(12), ''),
    "m/87'/1'/0'",
    networks.regtest,
  )
  const popup = await startSaffron(context, extensionId)
  const portal = await context.newPage()
  const wallets = popup.getByRole('list', { name: 'Wallets' })
  // The row reads its balance too once Reserve's first sync has ended, which it may not have.
  const reserveRow = /^Reserve/

  await test.step('fund Wallet 1, add Reserve to it, and pay from Wallet 1', async () => {
    await popup.getByRole('button', { name: 'Receive', exact: true }).click()
    fund((await popup.getByTestId('receive-address').textContent()) ?? '', '0.001')
    await popup.reload()

    await popup.getByRole('button', { name: 'Wallet 1' }).click()
    await popup.getByRole('button', { name: 'Add miniscript wallet to Wallet 1' }).click()

    const ownKey = await readMiniscriptKey(popup)

    await popup.getByRole('button', { name: 'Import a wallet' }).click()
    await popup
      .getByLabel('Descriptor or backup file')
      .fill(`tr(${ownKey}/<0;1>/*,pk(${cosigner}/<0;1>/*))`)
    await popup.getByLabel('Wallet name').fill('Reserve')
    await popup.getByRole('button', { name: 'Review' }).click()
    await popup.getByRole('button', { name: 'Add wallet' }).click()
    await popup.getByRole('button', { name: 'Reserve' }).click()
    await wallets.getByRole('button', { name: /^Wallet 1/ }).click()
    await expect(wallets).toHaveCount(0)
  })

  await test.step('set Reserve up in the portal', async () => {
    await portal.goto(portalUrl)

    const signIn = await approvalFor(portal, () =>
      portal.getByRole('button', { name: 'Sign in with Saffron' }).click(),
    )

    await Promise.all([
      signIn.waitForEvent('close', { timeout: 20_000 }),
      approveIn(signIn, 'Sign in'),
    ])

    const setUp = await approvalFor(portal, () =>
      portal
        .getByTestId('saffron-row')
        .filter({ hasText: 'Reserve' })
        .getByRole('button', { name: 'Share in portal' })
        .click(),
    )

    await Promise.all([
      setUp.waitForEvent('close', { timeout: 20_000 }),
      approveIn(setUp, 'Share in portal'),
    ])
    await expect(portal.getByRole('heading', { name: 'Reserve' })).toBeVisible({ timeout: 20_000 })
  })

  await test.step('Back up on chain: Saffron connects, pays the commit, the portal reveals, and the backup counts once a block holds the reveal', async () => {
    // Settings is also where a member copies the invite link or reads the policy, so the page
    // asks the backup index for the wallet's keys only once the member looks for the backup.
    const lookups: string[] = []
    const look = portal.getByRole('button', { name: 'Look for a backup' })

    portal.on('request', (request) => {
      if (request.url().includes('?tags=')) lookups.push(request.url())
    })
    await openSection(portal, 'Settings')
    await expect(look).toBeVisible({ timeout: 20_000 })
    await expect(portal.getByRole('button', { name: 'Download backup' })).toBeVisible()
    expect(lookups).toEqual([])
    await look.click()

    const backUp = portal.getByRole('button', { name: 'Back up on chain' })

    await expect(backUp).toBeVisible({ timeout: 20_000 })
    expect(lookups).not.toEqual([])

    const connect = await approvalFor(portal, () => backUp.click())
    const sending = await approvalFor(portal, () => approveIn(connect, 'Connect'))

    await expect(sending.getByRole('heading', { name: 'Send bitcoin' })).toBeVisible()
    await sending.screenshot({ path: 'test-results/approval-backup-commit.png' })
    await Promise.all([
      sending.waitForEvent('close', { timeout: 20_000 }),
      approveIn(sending, 'Send'),
    ])

    // The reveal is out, and until a block holds it the backup doesn't count: the row says it
    // waits, and offers no other payment.
    const waiting = portal.getByTestId('onchain-backup-waiting')
    const kept = portal.getByTestId('onchain-backup')
    // The page's own Check again is an icon, so the row's is the one with the words.
    const checkAgain = portal
      .getByRole('button', { name: 'Check again' })
      .filter({ hasText: 'Check again' })

    await expect(waiting).toContainText('waits for a block to confirm it', { timeout: 60_000 })
    await expect(kept).toHaveCount(0)
    await expect(backUp).toHaveCount(0)
    await expect(portal.getByRole('button', { name: 'Pay again' })).toHaveCount(0)
    await waiting.scrollIntoViewIfNeeded()
    await portal.screenshot({ path: 'test-results/portal-backup-confirming.png' })
    mine()

    // Esplora shows the block a moment after it is mined, so a look may come before it.
    await expect(async () => {
      if (await checkAgain.isVisible()) await checkAgain.click()

      await expect(kept).toContainText('Inscribed for good', { timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
    await kept.scrollIntoViewIfNeeded()
    await portal.screenshot({ path: 'test-results/portal-backup-on-chain.png' })

    // A fresh look finds it through the index.
    await portal.reload()
    await openSection(portal, 'Settings')
    await look.click()
    await expect(kept).toContainText('Inscribed for good', { timeout: 20_000 })
  })

  await test.step("a record of backups under way that this browser can no longer read is its row's error, and the rest of Settings stays", async () => {
    const kept = await portal.evaluate(() => {
      const record = localStorage.getItem('saffron-portal-pending-reveals')

      localStorage.setItem('saffron-portal-pending-reveals', 'not a record')

      return record
    })

    await portal.reload()
    await openSection(portal, 'Settings')
    await expect(portal.getByRole('button', { name: 'Download backup' })).toBeVisible({
      timeout: 20_000,
    })
    await expect(portal.getByRole('alert')).toContainText('is not valid JSON')
    await expect(portal.getByRole('button', { name: 'Look for a backup' })).toHaveCount(0)

    await portal.evaluate((record) => {
      if (record === null) localStorage.removeItem('saffron-portal-pending-reveals')
      else localStorage.setItem('saffron-portal-pending-reveals', record)
    }, kept)
  })

  await test.step("Saffron's details show the backup on chain", async () => {
    await popup.getByRole('button', { name: 'Wallet 1' }).click()
    await wallets.getByRole('button', { name: reserveRow }).click()
    await expect(wallets).toHaveCount(0)
    await popup.getByRole('button', { name: 'Wallet details' }).click()
    // Reserve's backup file is still due, so the Backup row says that, below Download backup, and
    // what is on chain shows in its sheet alone.
    await popup.getByRole('button', { name: 'Backup', exact: true }).click()
    await expect(popup.getByTestId('backup-on-chain')).toContainText('Inscribed in', {
      timeout: 20_000,
    })
    await popup.screenshot({
      path: 'test-results/popup-backup-on-chain.png',
      animations: 'disabled',
    })
    await popup.getByRole('button', { name: 'Close' }).click()
  })

  await test.step('removed from Saffron, Reserve comes back from its backup on chain', async () => {
    await popup.getByRole('button', { name: 'Back', exact: true }).click()
    await popup.getByRole('button', { name: 'Reserve' }).click()
    await popup.getByRole('button', { name: 'Options for Reserve' }).click()
    await popup.getByRole('menuitem', { name: 'Remove wallet' }).click()
    await popup.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
    await expect(wallets.getByRole('button', { name: reserveRow })).toHaveCount(0)

    await popup.getByRole('button', { name: 'Add miniscript wallet to Wallet 1' }).click()
    await popup.getByRole('button', { name: 'Restore from chain' }).click()
    await popup.getByRole('button', { name: 'Find backups on chain' }).click()
    await expect(popup.getByRole('button', { name: 'Restore Reserve' })).toBeVisible({
      timeout: 20_000,
    })
    await popup.screenshot({ path: 'test-results/popup-restore-on-chain.png' })
    await popup.getByRole('button', { name: 'Restore Reserve' }).click()

    // Anyone with one of the wallet's keys can file a backup, so Saffron shows it before adding.
    await expect(popup.getByText('only if both addresses below match')).toBeVisible()
    await expect(popup.getByTestId('review-key')).toHaveCount(2)
    await expect(popup.getByTestId('approval-ordinals-address')).toBeVisible()
    await popup.screenshot({ path: 'test-results/popup-restore-review.png' })
    await popup.getByRole('button', { name: 'Restore wallet' }).click()
    await expect(popup.getByRole('button', { name: 'Reserve' })).toBeVisible({ timeout: 20_000 })
  })
})
