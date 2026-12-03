import { keyExpressionAt, mnemonicToSeed, networks } from '@saffron/core'
import type { SaffronProvider } from '@saffron/provider'
import { newWalletSecret, walletIdOf } from '../../portal/src/events/wallet-keys'
import { emptyWalletFor } from './emptied-wallet'
import { expect, test } from './fixtures'
import { approveIn, readMiniscriptKey } from './flows'
import { portalUrl } from './local-services'
import {
  approvalFor,
  expectOwnKey,
  expectWalletPage,
  openSection,
  proveKeyWithSaffron,
  startSaffron,
  walletIdOfPage,
} from './portal-flows'

test.use({ actionTimeout: 20_000, navigationTimeout: 20_000 })

test("the portal lists Saffron's miniscript wallets at sign-in, and sets each up there", async ({
  context,
  extensionId,
}) => {
  test.setTimeout(180_000)

  const cosigner = keyExpressionAt(
    await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, ''),
    "m/87'/1'/0'",
    networks.regtest,
  )
  const emptySecret = newWalletSecret()
  const emptyInviteLink = `${portalUrl}/#${emptySecret}`
  const popup = await startSaffron(context, extensionId)
  const portal = await context.newPage()
  let vaultId = ''

  await test.step('add a wallet in Saffron, and one whose invite link leads to nothing', async () => {
    await popup.getByRole('button', { name: 'Wallet 1' }).click()
    await popup.getByRole('button', { name: 'Add miniscript wallet to Wallet 1' }).click()

    const ownKey = await readMiniscriptKey(popup)
    const policy = (blocks: number) =>
      `tr(${ownKey}/<0;1>/*,and_v(v:pk(${cosigner}/<0;1>/*),older(${blocks})))`

    await popup.getByRole('button', { name: 'Import a wallet' }).click()
    await popup.getByLabel('Descriptor or backup file').fill(policy(10))
    await popup.getByLabel('Wallet name').fill('Vault')
    await popup.getByRole('button', { name: 'Review' }).click()
    await popup.getByRole('button', { name: 'Add wallet' }).click()
    await expect(popup.getByRole('button', { name: 'Vault' })).toBeVisible({ timeout: 20_000 })

    await portal.goto(portalUrl)

    let added: Promise<unknown> = Promise.resolve()
    const approval = await approvalFor(portal, async () => {
      added = portal.evaluate(
        ({ wallet, inviteLink }) =>
          (window as unknown as { saffron: SaffronProvider }).saffron.addMiniscriptWallet({
            network: 'regtest',
            wallet,
            inviteLink,
          }),
        { wallet: policy(20), inviteLink: emptyInviteLink },
      )
    })

    await Promise.all([
      approval.waitForEvent('close', { timeout: 20_000 }),
      approveIn(approval, 'Add wallet'),
    ])
    expect(await added).toEqual({ name: 'Wallet 3', added: true, backedUp: false })
  })

  await test.step('signing in names both, and the start page lists them', async () => {
    const approval = await approvalFor(portal, () =>
      portal.getByRole('button', { name: 'Sign in with Saffron' }).click(),
    )

    await expect(approval.getByTestId('approval-miniscript-wallets')).toHaveText(/Vault.*Wallet 3/)
    await approval.screenshot({ path: 'test-results/approval-sign-in-wallets.png' })
    await Promise.all([
      approval.waitForEvent('close', { timeout: 20_000 }),
      approveIn(approval, 'Sign in'),
    ])

    // The wallet the relay has nothing for is listed with the one that has no link, and says that
    // sharing it sets it up under the link Saffron keeps, unless the list has it at another.
    await expect(portal.getByTestId('saffron-row')).toHaveText(
      [
        /Wallet 3.*Sharing reopens it for everyone who has its invite link/,
        /Vault.*Share in portal/,
      ],
      { timeout: 20_000 },
    )
    await expect(portal.getByTestId('wallet-row')).toHaveCount(0)
    await expect(portal.getByText('Nothing here')).toHaveCount(0)
    await portal.screenshot({ path: 'test-results/portal-saffron-wallets.png' })
  })

  await test.step('sharing one in the portal gives it an invite link, which Saffron opens from then on', async () => {
    const approval = await approvalFor(portal, () =>
      portal
        .getByTestId('saffron-row')
        .filter({ hasText: 'Vault' })
        .getByRole('button', { name: 'Share in portal' })
        .click(),
    )

    await expect(approval.getByTestId('approval-wallet-name')).toHaveText('Vault')
    // Approving hands the portal the backup and the key that opens it, so the window says what
    // the portal reads of the wallet.
    await expect(approval.getByTestId('set-up-disclosure')).toContainText(
      "The portal gets the wallet's backup and reads its keys, policy and addresses.",
    )
    await approval.screenshot({ path: 'test-results/approval-set-up.png' })
    await Promise.all([
      approval.waitForEvent('close', { timeout: 20_000 }),
      approveIn(approval, 'Share in portal'),
    ])
    await expect(portal.getByRole('heading', { name: 'Vault' })).toBeVisible({ timeout: 20_000 })
    // Sharing from Saffron confirms the wallet's opening key in the same flow, with no second window.
    await expect(portal.getByTestId('member-proof')).toHaveCount(0)
    await expectOwnKey(portal, 'Wallet1')
  })

  await test.step('a member names the key nobody named, and renames its own', async () => {
    // Saffron named its own key after the wallet that holds it; the cosigner's shows its letter.
    const card = portal.getByTestId('key-names')

    await expect(card.getByRole('textbox')).toHaveCount(1)
    await expect(card.getByRole('button', { name: 'Save names' })).toBeDisabled()
    await card.getByLabel('Key B').fill('Lawyer')
    await expect(card.getByRole('button', { name: 'Save names' })).toBeEnabled()
    await portal.screenshot({ path: 'test-results/portal-key-names.png', animations: 'disabled' })
    await card.getByRole('button', { name: 'Save names' }).click()
    await expect(card).toHaveCount(0, { timeout: 20_000 })

    await openSection(portal, 'Settings')
    await expect(portal.getByTestId('slot-1')).toContainText('Lawyer')
    await portal.getByTestId('slot-0').getByRole('button', { name: 'Rename' }).click()
    await portal.getByLabel('Name for Wallet1').fill('Lawyer')
    await portal.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(portal.getByTestId('slot-0')).toContainText('Another key is already named Lawyer')
    await portal.getByLabel('Name for Wallet1').fill('Mine')
    await portal.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(portal.getByTestId('slot-0')).toContainText('Mine', { timeout: 20_000 })
    await openSection(portal, 'Overview')
    await expectOwnKey(portal, 'Mine')
  })

  await test.step('Save to Saffron keeps the invite link and the names, which Saffron then shows', async () => {
    vaultId = walletIdOfPage(portal)

    await openSection(portal, 'Settings')

    const approval = await approvalFor(portal, () =>
      portal.getByRole('button', { name: 'Save to Saffron' }).click(),
    )

    await expect(
      approval.getByRole('heading', { name: "Keep this wallet's invite link and key names" }),
    ).toBeVisible()
    // Who can spend names the seed's own key as the portal named it, marked as Saffron's.
    await expect(approval.getByText('Mine (yours)', { exact: true })).toBeVisible()
    await expect(approval.getByText('Lawyer', { exact: true })).toBeVisible()
    await approval.screenshot({ path: 'test-results/approval-keep-names.png', fullPage: true })
    await Promise.all([
      approval.waitForEvent('close', { timeout: 20_000 }),
      approveIn(approval, 'Keep link'),
    ])
    await expect(portal.getByText('Saffron opens this page from Vault now.')).toBeVisible()

    // The wallet the portal added last is the active one.
    await popup.reload()
    await popup.getByRole('button', { name: 'Wallet 3' }).click()
    await popup.getByRole('button', { name: 'Vault', exact: true }).click()
    await popup.getByRole('button', { name: 'Wallet details' }).click()
    await popup.getByRole('button', { name: 'Keys' }).click()
    await expect(popup.getByTestId('wallet-key')).toHaveText([/^Mine/, /^Lawyer/])
    // Portal-linked wallets manage key names in the portal so cosigners stay aligned.
    await expect(popup.getByRole('button', { name: 'Edit in portal' })).toBeVisible()
    await expect(popup.getByRole('button', { name: 'Rename' })).toHaveCount(0)
    await popup.screenshot({ path: 'test-results/popup-key-rename.png' })
    await popup.getByRole('button', { name: 'Close' }).click()

    const [opened] = await Promise.all([
      context.waitForEvent('page'),
      popup.getByRole('button', { name: 'Open in portal' }).click(),
    ])

    await expectWalletPage(opened, vaultId)
    await opened.close()
  })

  await test.step('the wallet the relay has nothing for shares the same way, under that secret, and takes a user who moved on nowhere', async () => {
    await portal.goto(portalUrl)

    const old = portal.getByTestId('saffron-row').filter({ hasText: 'Wallet 3' })
    const listed = portal.getByTestId('wallet-row').filter({ hasText: 'Wallet 3' })
    const approval = await approvalFor(portal, () =>
      old.getByRole('button', { name: 'Share in portal' }).click(),
    )

    // The user goes on to another page while Saffron asks. Sharing ends all the same, and leaves
    // them there: the wallet is on their list to open.
    await portal.getByRole('link', { name: 'New wallet' }).click()
    await Promise.all([
      approval.waitForEvent('close', { timeout: 20_000 }),
      approveIn(approval, 'Share in portal'),
    ])
    // Saffron keeps the invite link after the list has the wallet, and sharing ends only then.
    await portal.waitForTimeout(1_500)
    await expect(portal).toHaveURL(`${portalUrl}/new`)
    await portal.getByRole('link', { name: 'Saffron portal' }).click()
    await listed.getByRole('link').click()
    await expect(portal.getByRole('heading', { name: 'Wallet 3' })).toBeVisible({
      timeout: 20_000,
    })
    expect(walletIdOfPage(portal)).toBe(walletIdOf(emptySecret))

    await portal.goto(portalUrl)
    await expect(portal.getByTestId('wallet-row')).toHaveCount(2)
    await expect(portal.getByTestId('saffron-row')).toHaveCount(0)
  })

  await test.step("a wallet the portal no longer has is set up again, from the list's copy", async () => {
    await emptyWalletFor(portal, vaultId)
    await portal.goto(portalUrl)

    const vault = portal.getByTestId('wallet-row').filter({ hasText: 'Vault' })

    await expect(vault).toContainText('Gone from the portal', { timeout: 20_000 })
    await portal.screenshot({ path: 'test-results/portal-wallet-gone.png' })
    await vault.getByRole('link').click()
    await expect(portal.getByTestId('gone-wallet')).toContainText('The portal no longer has Vault')
    await portal.screenshot({ path: 'test-results/portal-set-up-again.png' })
    await portal.getByRole('button', { name: 'Set it up again' }).click()

    await expect(portal.getByRole('heading', { name: 'Vault' })).toBeVisible({ timeout: 20_000 })
    await expectWalletPage(portal, vaultId)
    await proveKeyWithSaffron(portal, 'test-results/approval-key-proof.png')
    await expectOwnKey(portal, 'Mine')
    await openSection(portal, 'Settings')
    await expect(portal.getByTestId('slot-0')).toContainText('Mine')
    await expect(portal.getByTestId('slot-1')).toContainText('Lawyer')
  })
})
