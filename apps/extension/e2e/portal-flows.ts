import { readFileSync } from 'node:fs'
import type { BrowserContext, Page } from '@playwright/test'
import {
  accountId,
  addressAccount,
  createStandardAccount,
  networks,
  newSignInChallenge,
  paymentAddress,
  privateKeysAt,
  signInText,
  signLegacyMessage,
} from '@saffron/core'
import { accountPath, parseSignInAnswer } from '../../relay/src/protocol'
import { expect } from './fixtures'
import { approveIn, backUpNewMnemonic, popupSize, setPassword } from './flows'
import { portalUrl, relayOrigin } from './local-services'

const approvalSize = { width: 380, height: 600 }

export async function startSaffron(context: BrowserContext, extensionId: string): Promise<Page> {
  const popup = await context.newPage()

  await popup.setViewportSize(popupSize)
  await popup.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(popup)
  await setPassword(popup)
  await expect(popup.getByRole('button', { name: 'Wallet 1' })).toBeVisible({ timeout: 20_000 })

  return popup
}

// Clicks something that opens Saffron's approval window, and returns that window.
export async function approvalFor(page: Page, action: () => Promise<unknown>): Promise<Page> {
  const [approval] = await Promise.all([
    page.context().waitForEvent('page', { timeout: 20_000 }),
    action(),
  ])

  await approval.waitForLoadState()
  await approval.setViewportSize(approvalSize)

  return approval
}

// Moves an approval window from outside its page, as another extension can with
// chrome.windows.update: the page hears no event of it.
export async function moveWindow(approval: Page): Promise<void> {
  const session = await approval.context().newCDPSession(approval)
  const { windowId, bounds } = await session.send('Browser.getWindowForTarget')

  await session.send('Browser.setWindowBounds', {
    windowId,
    bounds: { left: (bounds.left ?? 0) + 40, top: (bounds.top ?? 0) + 30 },
  })
  await session.detach()
}

// From the sign-in screen the portal shows on any page until its browser signs in.
export async function signInWithSaffron(portal: Page, screenshot?: string): Promise<void> {
  const approval = await approvalFor(portal, () =>
    portal.getByRole('button', { name: 'Sign in with Saffron' }).click(),
  )

  await expect(approval.getByTestId('approval-origin')).toHaveText(portalUrl)

  if (screenshot) await approval.screenshot({ path: screenshot, animations: 'disabled' })

  await Promise.all([
    approval.waitForEvent('close', { timeout: 20_000 }),
    approveIn(approval, 'Sign in'),
  ])
  await expect(portal.getByTestId('portal-account')).toBeVisible({ timeout: 20_000 })
}

// The portal counts what a member posts only once they prove a key: the card picks the slot this
// account added first.
export async function proveKeyWithSaffron(portal: Page, screenshot?: string): Promise<void> {
  const approval = await approvalFor(portal, () =>
    portal
      .getByTestId('member-proof')
      .getByRole('button', { name: 'Confirm with Saffron' })
      .click(),
  )

  await expect(approval.getByTestId('approval-origin')).toHaveText(portalUrl)

  await expect(approval.getByTestId('approval-statement')).toContainText(
    `Wallet: ${walletIdOfPage(portal)}`,
  )

  if (screenshot) await approval.screenshot({ path: screenshot, animations: 'disabled' })

  await Promise.all([
    approval.waitForEvent('close', { timeout: 20_000 }),
    approveIn(approval, 'Confirm'),
  ])
  await expect(portal.getByTestId('member-proof')).toHaveCount(0, { timeout: 20_000 })
}

// The policy line on the wallet's page marks the keys this account proved it holds.
export async function expectOwnKey(portal: Page, name = ''): Promise<void> {
  await expect(portal.getByTestId('policy-lines')).toContainText(`${name} (you)`, {
    timeout: 20_000,
  })
}

export async function openPortal(portal: Page): Promise<void> {
  await portal.goto(portalUrl)
  await signInWithSaffron(portal)
}

// Another wallet signs the shown text by its first payment address's key, as a person would
// paste it in.
export async function signInWithAddressKey(portal: Page, seed: Uint8Array): Promise<string> {
  const { address, privateKey } = addressKey(seed)

  await portal.goto(portalUrl)
  await portal.getByRole('button', { name: 'Sign with another wallet' }).click()

  const text = (await portal.getByTestId('sign-in-text').textContent()) ?? ''

  await portal.getByLabel('Address').fill(address)
  await portal.getByLabel('Signature').fill(signLegacyMessage(text, privateKey))
  await portal.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(portal.getByTestId('portal-account')).toBeVisible({ timeout: 20_000 })

  return address
}

// A session for a member who skips the portal and talks to the relay straight.
export async function relaySignIn(seed: Uint8Array): Promise<{ account: string; session: string }> {
  const { address, privateKey } = addressKey(seed)
  const account = accountId(addressAccount(address))
  const text = signInText(newSignInChallenge(portalUrl, Date.now()))
  const answer = await fetch(`${relayOrigin}${accountPath(account, 'sessions')}`, {
    method: 'POST',
    body: JSON.stringify({ text, signature: signLegacyMessage(text, privateKey) }),
  })
  const signedIn = parseSignInAnswer(await answer.text())

  if (!signedIn) throw new Error(`The relay refused the sign-in: ${answer.status}`)

  return { account, session: signedIn.session }
}

function addressKey(seed: Uint8Array): { address: string; privateKey: Uint8Array } {
  const { address, path } = paymentAddress(
    createStandardAccount(seed, networks.regtest),
    'receive',
    0,
  )
  const [privateKey] = privateKeysAt(seed, [path]).values()

  if (!privateKey) throw new Error('No key for the address')

  return { address, privateKey }
}

// Sets up a 2-of-3 of Alice, Bob and Carol, Taproot unless SegWit v0 is picked.
export async function createWallet(
  portal: Page,
  name: string,
  scriptType: 'Taproot' | 'SegWit v0' = 'Taproot',
): Promise<void> {
  await portal.goto(`${portalUrl}/new`)
  await portal.getByLabel('Name').fill(name)
  await portal.getByTestId('template-multisig').click()

  if (scriptType !== 'Taproot') {
    await portal.getByTestId('toggle-advanced').click()
    await portal.getByRole('button', { name: scriptType, exact: true }).click()
  }

  await portal.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(portal.getByRole('heading', { name })).toBeVisible({ timeout: 20_000 })
}

// Sharing a Saffron key in the portal also confirms membership in the same approval.
export async function shareSaffronKey(
  portal: Page,
  slot: number,
  screenshot?: string,
): Promise<string> {
  const approval = await approvalFor(portal, () =>
    portal.getByTestId(`slot-${slot}`).getByRole('button', { name: 'Use Saffron' }).click(),
  )

  await expect(approval.getByTestId('approval-origin')).toHaveText(portalUrl)
  await expect(approval.getByTestId('approval-statement')).toContainText(
    `Wallet: ${walletIdOfPage(portal)}`,
  )

  const key = (await approval.getByTestId('approval-key').textContent()) ?? ''

  if (screenshot) await approval.screenshot({ path: screenshot, animations: 'disabled' })

  await Promise.all([
    approval.waitForEvent('close', { timeout: 20_000 }),
    approveIn(approval, 'Share & confirm'),
  ])
  await expect(portal.getByTestId(`slot-${slot}`)).toContainText(key)
  await expectOwnKey(portal)

  return key
}

export async function pasteKey(portal: Page, slot: number, key: string): Promise<void> {
  const row = portal.getByTestId(`slot-${slot}`)
  const other = row.getByTestId('other-signer')

  if (await other.isVisible()) await other.click()

  await row.getByRole('button', { name: 'Paste a key' }).click()
  await row.getByLabel(/^Key for /).fill(key)
  await portal.getByRole('button', { name: 'Add key' }).click()
}

export type WalletPageName = 'Overview' | 'Receive' | 'Settings'

// The wallet's own page, from wherever under the wallet the tab is. Setup stands in its place
// until the member leaves it, and a page whose last key was just added is still on its way
// there, so this waits for one or the other to show. A proposal's sheet closes, and a page under
// the wallet's goes back.
async function showWalletPage(portal: Page): Promise<void> {
  const finish = portal.getByRole('button', { name: 'Continue to wallet' })
  const walletPage = portal.getByTestId('wallet-page')
  const close = portal.getByRole('dialog').getByRole('button', { name: 'Close' })
  const overview = portal.locator('[data-testid="wallet-page"][data-page="overview"]')

  await expect(finish.or(walletPage).first()).toBeVisible({ timeout: 20_000 })

  if (await finish.isVisible()) await finish.click()
  if (await close.isVisible()) await close.click()

  if (!(await overview.isVisible())) {
    const overviewTab = portal.getByRole('link', { name: 'Overview', exact: true })

    if (await overviewTab.isVisible()) {
      await overviewTab.click()
    } else {
      await portal.getByRole('link', { name: 'Back', exact: true }).click()

      // Back from a replacement's form opens the proposal it would replace.
      if (await close.isVisible()) await close.click()
    }
  }

  await expect(overview).toBeVisible()
}

// Receive and the wallet's keys, policy and backup are each a page under the wallet's own.
export async function openSection(portal: Page, name: WalletPageName): Promise<void> {
  await showWalletPage(portal)

  if (name === 'Receive') await portal.getByRole('link', { name: 'Receive', exact: true }).click()
  if (name === 'Settings') await portal.getByTestId('policy-lines').click()
}

// Tells whether the page showed the wallet's own page since this was called. The steps of a
// wallet being set up stand in its place, and a page that drew it even for a frame on its way
// to the step that checks and saves would take a click meant for the step.
export async function watchForWalletPage(portal: Page): Promise<() => Promise<boolean>> {
  await portal.evaluate(() => {
    const seen = window as unknown as { walletPageShown: boolean }

    seen.walletPageShown = false
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="wallet-page"]')) seen.walletPageShown = true
    }).observe(document.body, { childList: true, subtree: true })
  })

  return () =>
    portal.evaluate(() => (window as unknown as { walletPageShown: boolean }).walletPageShown)
}

// A wallet's page names its ID: /wallets/<wallet ID>/…
export function walletIdOfPage(page: Page): string {
  return new URL(page.url()).pathname.split('/')[2] ?? ''
}

export async function expectWalletPage(page: Page, walletId: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/wallets/${walletId}(/|$)`), { timeout: 20_000 })
}

// What a member sends a cosigner.
export async function inviteLink(portal: Page): Promise<string> {
  const visible = portal.getByTestId('invite-link')

  if (!(await visible.isVisible())) await openSection(portal, 'Settings')

  return (await portal.getByTestId('invite-link').textContent()) ?? ''
}

// A cosigner opens the link they were sent. Any page could send their tab there, so the portal
// asks before it joins a wallet their list doesn't have.
export async function openInvite(portal: Page, link: string): Promise<void> {
  await portal.goto(link)
  await expect(portal.getByTestId('invited-wallet')).toContainText("isn't on your list")
  await portal.getByRole('button', { name: 'Open wallet' }).click()
}

// Setup shows the addresses once the last key is in and the wallet is built, and a wallet past
// setup shows them under Receive.
export async function builtAddress(portal: Page, testId: string): Promise<string> {
  await expect(
    portal.getByTestId('setup-verify-save').or(portal.getByTestId('wallet-page')).first(),
  ).toBeVisible({ timeout: 20_000 })

  if (!(await portal.getByTestId(testId).isVisible())) {
    await openSection(portal, 'Receive')

    if (!(await portal.getByTestId(testId).isVisible())) {
      const tab = testId === 'ordinals-address' ? 'Protected' : 'Bitcoin'

      await portal.getByRole('tab', { name: tab }).click()
    }
  }

  await expect(portal.getByTestId(testId)).toBeVisible({ timeout: 20_000 })

  return (await portal.getByTestId(testId).textContent()) ?? ''
}

export async function addToSaffron(
  portal: Page,
  ordinalsAddress: string,
  screenshot?: string,
  confirmBackupInline = false,
) {
  const saveButton = portal.getByRole('button', { name: 'Save to Saffron' })

  if (!(await saveButton.isVisible())) await openSection(portal, 'Settings')

  const approval = await approvalFor(portal, () => saveButton.click())

  await expect(approval.getByTestId('approval-ordinals-address')).toHaveText(ordinalsAddress)

  if (confirmBackupInline) {
    const [download] = await Promise.all([
      approval.waitForEvent('download', { timeout: 20_000 }),
      approval
        .getByTestId('approval-backup-box')
        .getByRole('button', { name: 'Download backup' })
        .click(),
    ])

    expect(readFileSync(await download.path(), 'utf8')).toMatch(/^QklQMTM4/)
    await approval.getByLabel('I saved this backup file').check()
  }

  if (screenshot)
    await approval.screenshot({ path: screenshot, fullPage: true, animations: 'disabled' })

  await Promise.all([
    approval.waitForEvent('close', { timeout: 20_000 }),
    approveIn(approval, 'Add wallet'),
  ])
  // Saffron shows the wallet's addresses only once its backup is saved there, so the portal says
  // when it isn't yet.
  await expect(
    portal.getByText(
      confirmBackupInline
        ? /^Saved .* to Saffron\.$/
        : /^Saved .* to Saffron\. Back it up there to see its addresses\.$/,
    ),
  ).toBeVisible()
}

// What Saffron shows at receive index 0, once the backup is saved.
export async function saffronOrdinalsAddress(
  popup: Page,
  walletName: string,
  screenshot?: string,
): Promise<string> {
  await popup.reload()
  await expect(popup.getByRole('button', { name: walletName })).toBeVisible({ timeout: 20_000 })
  await expect(popup.getByTestId('backup-reminder')).toBeVisible()
  if (screenshot) await popup.screenshot({ path: screenshot })
  await popup.getByRole('button', { name: 'Receive', exact: true }).click()

  const [download] = await Promise.all([
    popup.waitForEvent('download', { timeout: 20_000 }),
    popup.getByRole('button', { name: 'Download backup' }).click(),
  ])

  expect(readFileSync(await download.path(), 'utf8')).toMatch(/^QklQMTM4/)
  await popup.getByRole('button', { name: 'I saved it' }).click()
  await popup.getByRole('tab', { name: 'Protected' }).click()
  await expect(popup.getByTestId('receive-address')).toBeVisible({ timeout: 20_000 })

  return (await popup.getByTestId('receive-address').textContent()) ?? ''
}

// The portal opens a backup file with one of the wallet's keys.
export async function openBackupWith(portal: Page, path: string, key: string): Promise<void> {
  const keyField = portal.getByLabel("One of the wallet's keys")

  // A file a key didn't open stays picked, in the page's place, for another key to try.
  if (!(await keyField.isVisible())) await portal.getByLabel('Open backup').setInputFiles(path)

  await keyField.fill(key)
  await portal.getByRole('button', { name: 'Open', exact: true }).click()
}
