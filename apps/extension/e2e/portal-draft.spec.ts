import type { Page } from '@playwright/test'
import { keyExpressionAt, mnemonicToSeed, networks } from '@saffron/core'
import type { SaffronProvider } from '@saffron/provider'
import { newWalletSecret, walletIdOf } from '../../portal/src/events/wallet-keys'
import { maximumHandoffMessage } from '../src/shared/spend-path'
import { expect, test } from './fixtures'
import { addMiniscriptWallet, approveIn, expectFeeRate, readMiniscriptKey } from './flows'
import { portalUrl } from './local-services'
import {
  approvalFor,
  openPortal,
  openSection,
  signInWithSaffron,
  startSaffron,
  walletIdOfPage,
} from './portal-flows'
import { coreAddresses, esploraUrl, fund, minerAddress } from './regtest'

test.use({ actionTimeout: 20_000, navigationTimeout: 20_000 })

// Send's footer opens the portal in a new tab. Only the handoff travels in its address: what the
// draft pays stays in Saffron until the portal asks for it.
async function continueInPortal(popup: Page, parameter: 'open' | 'draft'): Promise<Page> {
  const [portal] = await Promise.all([
    popup.context().waitForEvent('page', { timeout: 20_000 }),
    popup.getByRole('button', { name: 'Continue in portal' }).click(),
  ])

  await portal.waitForLoadState()

  expect(new URL(await loadedAddress(portal)).search).toMatch(
    new RegExp(`^\\?${parameter}=[0-9a-f-]{36}$`),
  )

  return portal
}

// The address the tab loaded: the portal's own moves between its pages leave this entry alone.
function loadedAddress(portal: Page): Promise<string> {
  return portal.evaluate(() => performance.getEntriesByType('navigation')[0]?.name ?? '')
}

// What Saffron answers a page that asks for the payment of the handoff it was opened with.
async function askForDraftAgain(portal: Page): Promise<string> {
  const handoff = new URL(await loadedAddress(portal)).searchParams.get('draft') ?? ''

  return portal.evaluate(
    (asked) =>
      (window as unknown as { saffron: SaffronProvider }).saffron
        .openMiniscriptDraft({ handoff: asked, network: 'regtest', descriptor: 'none' })
        .then(
          () => 'handed over',
          (refused: { message: string }) => refused.message,
        ),
    handoff,
  )
}

async function expectProposalForm(portal: Page, name = 'Shared'): Promise<void> {
  await expect(portal).toHaveURL(/\/wallets\/[^/]+\/proposals\/new$/, { timeout: 20_000 })
  await expect(portal.getByRole('heading', { name })).toBeVisible({ timeout: 20_000 })
}

// Esplora stops answering for one read of the wallet, which the page asks for with Check again.
async function failNextRead(portal: Page): Promise<void> {
  const esplora = `${esploraUrl}/**`

  await portal.route(esplora, (route) => route.abort())
  await portal.getByRole('button', { name: 'Check again' }).click()
  await expect(portal.getByText("Couldn't read this wallet")).toBeVisible({ timeout: 20_000 })
  await portal.unroute(esplora)
}

// The account's list of wallets, which the relay answers at the portal's own origin.
function isWalletListRead(url: URL): boolean {
  return /^\/accounts\/[^/]+\/wallets$/.test(url.pathname)
}

function cosignerKey(): Promise<string> {
  return mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '').then((seed) =>
    keyExpressionAt(seed, "m/87'/1'/0'", networks.regtest),
  )
}

test("Send's Continue in portal fills the portal's proposal form, for a wallet that isn't at a portal yet and for one that is", async ({
  context,
  extensionId,
}) => {
  test.setTimeout(240_000)

  const cosigner = await cosignerKey()
  const recipient = minerAddress('bech32m')
  const popup = await startSaffron(context, extensionId)

  await test.step('add a 2-of-2 the seed signs only with its cosigner, and fund it', async () => {
    const descriptor = await addMiniscriptWallet(
      popup,
      { active: 'Wallet 1', parent: 'Wallet 1', name: 'Shared' },
      (ownKey) => `wsh(multi(2,${ownKey}/<0;1>/*,${cosigner}/<0;1>/*))`,
    )
    const [, payment, kept] = coreAddresses(descriptor.replaceAll('/<0;1>/*', '/0/*'), 0, 2)

    fund(payment ?? '', '0.3')
    fund(kept ?? '', '0.2')
    await popup.reload()
    await expect(popup.getByTestId('total-balance')).toHaveText(/^0\.5\s*BTC$/, {
      timeout: 20_000,
    })
  })

  await test.step('lock one of its two coins, which only Saffron knows of', async () => {
    const sheet = popup.getByRole('dialog')

    await popup.getByRole('tab', { name: 'Coins' }).click()
    await popup
      .getByRole('list', { name: 'Coins' })
      .getByRole('listitem')
      .filter({ hasText: '0.2' })
      .click()
    await sheet.getByRole('button', { name: 'Lock coin' }).click()
    await expect(sheet.getByRole('button', { name: 'Unlock coin' })).toBeVisible({
      timeout: 20_000,
    })
    await popup.keyboard.press('Escape')
  })

  await test.step('sign in to the portal, which has nothing of the wallet yet', async () => {
    const portal = await context.newPage()

    await openPortal(portal)
    await expect(portal.getByTestId('saffron-row')).toHaveText(/Shared.*Share in portal/, {
      timeout: 20_000,
    })
    await portal.close()
  })

  await test.step('Send hands a payment to the default portal, which sets the wallet up and fills the form', async () => {
    // A wallet the seed can't spend alone proposes, and Send starts on its path with cosigners.
    await popup.getByRole('button', { name: 'Propose' }).click()
    await expect(popup.getByTestId('cosigned-path')).toHaveAttribute('aria-pressed', 'true')
    await expect(popup.getByText(/^Available: 0\.3 BTC/)).toBeVisible()
    await popup.getByLabel('Recipient').fill(recipient)
    await popup.getByLabel('Amount (BTC)').fill('0.1')
    await expectFeeRate(popup)

    const portal = await continueInPortal(popup, 'open')

    await expectProposalForm(portal)
    // A wallet shared from Saffron opens on its own page, already confirmed as a member.
    await expect(portal.getByTestId('setup-flow')).toHaveCount(0)
    await expect(portal.getByTestId('member-proof')).toHaveCount(0)
    await expect(portal.getByLabel('Recipient')).toHaveValue(recipient, { timeout: 20_000 })
    await expect(portal.getByLabel('Amount (BTC)')).toHaveValue('0.1')
    await expect(portal.getByRole('button', { name: 'Propose', exact: true })).toBeEnabled()
    await portal.screenshot({ path: 'test-results/portal-draft-from-send.png', fullPage: true })
    await portal.close()
  })

  await test.step('Send hands Max to the wallet at its invite link, and the portal works the amount out', async () => {
    await popup.getByRole('button', { name: 'Max' }).click()
    await expect(popup.getByText(maximumHandoffMessage)).toBeVisible()
    await popup.screenshot({ path: 'test-results/send-maximum-in-portal.png' })

    // A handoff lasts five minutes, and the page's first read of the wallet's coins may take
    // longer, or fail: the page has the payment from Saffron once it has built the wallet, which
    // takes the chain's tip alone.
    const addressReads = `${esploraUrl}/address**`

    await context.route(addressReads, (route) => route.abort())

    const portal = await continueInPortal(popup, 'draft')

    await expect(portal.getByText("Couldn't read this wallet")).toBeVisible({ timeout: 20_000 })
    expect(await askForDraftAgain(portal)).toContain('has expired')
    await context.unroute(addressReads)
    await portal.getByRole('button', { name: 'Check again' }).click()

    await expectProposalForm(portal)
    await expect(portal.getByLabel('Recipient')).toHaveValue(recipient, { timeout: 20_000 })
    // All of the coin left free, less the fee: the draft names the locked one, which Saffron would
    // sign no proposal for.
    await expect(portal.getByLabel('Amount (BTC)')).toHaveValue(/^0\.29\d+$/, { timeout: 20_000 })
    await expect(portal.getByText('0.3 BTC ready')).toBeVisible()
    await portal.getByRole('button', { name: 'Propose', exact: true }).click()
    await expect(portal).toHaveURL(/\/proposals\/[0-9a-f]{64}\/\d+$/, { timeout: 20_000 })
    await expect(portal.getByTestId('proposal').first()).toBeVisible({ timeout: 20_000 })
  })
})

// A relay that started fresh has nothing for the invite link Saffron kept, and the page it opens
// offers to share the wallet again.
test('a payment Send hands to a wallet the relay has nothing for fills its form once the wallet is shared', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(180_000)

  const cosigner = await cosignerKey()
  const recipient = minerAddress('bech32m')
  const emptySecret = newWalletSecret()
  const popup = await startSaffron(context, extensionId)
  const signedIn = await context.newPage()

  await test.step('Saffron takes a 2-of-2 with an invite link that leads to nothing, and signs in', async () => {
    await popup.getByRole('button', { name: 'Wallet 1' }).click()
    await popup.getByRole('button', { name: 'Add miniscript wallet to Wallet 1' }).click()

    const ownKey = await readMiniscriptKey(popup)

    await signedIn.goto(portalUrl)

    let added: Promise<unknown> = Promise.resolve()
    const approval = await approvalFor(signedIn, async () => {
      added = signedIn.evaluate(
        ({ wallet, inviteLink }) =>
          (window as unknown as { saffron: SaffronProvider }).saffron.addMiniscriptWallet({
            network: 'regtest',
            wallet,
            inviteLink,
          }),
        {
          wallet: `wsh(multi(2,${ownKey}/<0;1>/*,${cosigner}/<0;1>/*))`,
          inviteLink: `${portalUrl}/#${emptySecret}`,
        },
      )
    })

    await Promise.all([
      approval.waitForEvent('close', { timeout: 20_000 }),
      approveIn(approval, 'Add wallet'),
    ])
    expect(await added).toMatchObject({ name: 'Wallet 2', added: true })
    await signInWithSaffron(signedIn)
    await expect(signedIn.getByTestId('saffron-row')).toHaveText(
      /Wallet 2.*Sharing reopens it for everyone who has its invite link/,
      { timeout: 20_000 },
    )
    await signedIn.close()
  })

  const portal =
    await test.step('Send opens the invite link with the payment, and the page offers to share the wallet', async () => {
      await popup.reload()
      await popup.getByRole('button', { name: 'Propose' }).click()
      await expect(popup.getByTestId('cosigned-path')).toHaveAttribute('aria-pressed', 'true')
      await popup.getByLabel('Recipient').fill(recipient)
      await popup.getByLabel('Amount (BTC)').fill('0.1')
      await expectFeeRate(popup)

      const portal = await continueInPortal(popup, 'draft')

      await expect(portal.getByTestId('not-set-up-here')).toContainText(
        "Wallet 2 isn't at this portal under the invite link Saffron keeps. Sharing reopens it for everyone who has that link, or opens your copy if your list already has one.",
      )

      const approval = await approvalFor(portal, () =>
        portal.getByRole('button', { name: 'Share in portal' }).click(),
      )
      // The wallet's events reach the open page before the set-up ends, and the page it then shows
      // is the one to check: the form drawn meanwhile says nothing of where sharing lands.
      const shown = portal.waitForEvent('framenavigated', {
        predicate: (frame) => new URL(frame.url()).pathname.startsWith('/wallets/'),
        timeout: 20_000,
      })

      await Promise.all([
        approval.waitForEvent('close', { timeout: 20_000 }),
        approveIn(approval, 'Share in portal'),
      ])
      await shown

      // The wallet opens on the form Send asked for, under the secret Saffron kept, not on Overview.
      await expectProposalForm(portal, 'Wallet 2')
      expect(walletIdOfPage(portal)).toBe(walletIdOf(emptySecret))
      await expect(portal.getByTestId('member-proof')).toHaveCount(0)
      await expect(portal.getByLabel('Recipient')).toBeVisible({ timeout: 20_000 })
      await expect(portal.getByLabel('Recipient')).toHaveValue(recipient)
      await expect(portal.getByLabel('Amount (BTC)')).toHaveValue('0.1')
      await portal.screenshot({
        path: 'test-results/portal-draft-after-sharing.png',
        fullPage: true,
      })

      return portal
    })

  // The form closes when a read of the chain fails, and the one that opens after the next read
  // mustn't bring back the recipient the member replaced.
  await test.step('a failed read closes the form, which comes back as the member left it', async () => {
    const changed = minerAddress('bech32')

    await portal.getByLabel('Recipient').fill(changed)
    await portal.getByRole('button', { name: 'Fast', exact: true }).click()
    await failNextRead(portal)
    await expect(portal.getByLabel('Recipient')).toHaveCount(0)
    await portal.getByRole('button', { name: 'Check again' }).click()
    await expect(portal.getByLabel('Recipient')).toHaveValue(changed, { timeout: 20_000 })
    await expect(portal.getByLabel('Amount (BTC)')).toHaveValue('0.1')
    await expect(portal.getByRole('button', { name: 'Fast', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  const overviewAddress = /\/wallets\/[^/]+$/

  // A reload ends the page and the payment with it. The entry it opened would then open an empty
  // form, which knows none of the coins locked in Saffron, where the member's payment was.
  await test.step("the payment's page, loaded again, opens the wallet's overview and no empty form", async () => {
    await portal.reload()
    await expect(portal).toHaveURL(overviewAddress, { timeout: 20_000 })
    await expect(portal.getByRole('link', { name: 'New proposal' }).first()).toBeVisible({
      timeout: 20_000,
    })
    await expect(portal.getByLabel('Recipient')).toHaveCount(0)
  })

  await test.step('the payment fills the form once: the wallet opened again starts an empty one', async () => {
    await portal.getByRole('link', { name: 'All wallets' }).click()
    await portal.getByTestId('wallet-row').filter({ hasText: 'Wallet 2' }).getByRole('link').click()
    await portal.getByRole('link', { name: 'New proposal' }).first().click()
    await expect(portal).toHaveURL(/\/proposals\/new$/)
    await expect(portal.getByLabel('Recipient')).toBeVisible({ timeout: 20_000 })
    await expect(portal.getByLabel('Recipient')).toHaveValue('')
    await expect(portal.getByLabel('Amount (BTC)')).toHaveValue('')
  })

  await test.step('a handoff Saffron refuses leaves no form to fill in the payment again', async () => {
    await portal.goto(`${portalUrl}/?draft=${crypto.randomUUID()}#${emptySecret}`)
    await expect(portal.getByTestId('draft-failed')).toContainText('has expired', {
      timeout: 20_000,
    })
    await expect(portal.getByLabel('Recipient')).toHaveCount(0)
    await portal.screenshot({ path: 'test-results/portal-draft-refused.png', fullPage: true })

    // The refusal outlives the form too: the one a later read opens fills in nothing unasked.
    await failNextRead(portal)
    await expect(portal.getByTestId('draft-failed')).toHaveCount(0)
    await portal.getByRole('button', { name: 'Check again' }).click()
    await expect(portal.getByTestId('draft-failed')).toContainText('has expired', {
      timeout: 20_000,
    })
    await expect(portal.getByLabel('Recipient')).toHaveCount(0)
    await portal.getByRole('button', { name: 'Start an empty proposal' }).click()
    await expect(portal.getByLabel('Recipient')).toHaveValue('')

    // The proposal is the member's own from here: another page and back finds it as they left
    // it, as it does any form they started.
    await portal.getByLabel('Recipient').fill(recipient)
    await openSection(portal, 'Settings')
    await expect(portal.getByTestId('wallet-settings')).toBeVisible()
    // Back to the wallet's page, then to the form the member left for it.
    await portal.goBack()
    await portal.goBack()
    await expect(portal).toHaveURL(/\/proposals\/new$/)
    await expect(portal.getByLabel('Recipient')).toHaveValue(recipient)
  })

  // The refusal is kept as long as the page. Loaded again, the page would open the empty proposal
  // the refusal stood in place of, unasked.
  await test.step("a refused payment's page, loaded again, opens no empty form either", async () => {
    await portal.goto(`${portalUrl}/?draft=${crypto.randomUUID()}#${emptySecret}`)
    await expect(portal.getByTestId('draft-failed')).toContainText('has expired', {
      timeout: 20_000,
    })
    await portal.reload()
    await expect(portal).toHaveURL(overviewAddress, { timeout: 20_000 })
    await expect(portal.getByRole('link', { name: 'New proposal' }).first()).toBeVisible({
      timeout: 20_000,
    })
    await expect(portal.getByTestId('draft-failed')).toHaveCount(0)
    await expect(portal.getByLabel('Recipient')).toHaveCount(0)
    await portal.getByRole('link', { name: 'New proposal' }).first().click()
    await expect(portal.getByLabel('Recipient')).toHaveValue('', { timeout: 20_000 })
  })

  // The wallet's page draws nothing until the account's list is read, and a member who leaves it
  // before then left it all the same: Saffron is never asked for the payment.
  await test.step("a payment whose page was left before the account's list was read fills no later form", async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })

    await portal.route(isWalletListRead, async (route) => {
      await held
      await route.continue()
    })
    await portal.goto(`${portalUrl}/?draft=${crypto.randomUUID()}#${emptySecret}`)
    await expect(portal.getByText('Loading your wallets…')).toBeVisible({ timeout: 20_000 })
    await portal.getByRole('link', { name: 'Saffron portal' }).click()
    release()
    await portal.getByTestId('wallet-row').filter({ hasText: 'Wallet 2' }).getByRole('link').click()
    await portal.unroute(isWalletListRead)
    await portal.getByRole('link', { name: 'New proposal' }).first().click()
    await expect(portal.getByLabel('Recipient')).toHaveValue('', { timeout: 20_000 })
    await expect(portal.getByTestId('draft-failed')).toHaveCount(0)
  })

  const listed = portal.getByTestId('wallet-row').filter({ hasText: 'Wallet 2' })

  // The handoff leaves the address as the portal reads it, so the entry it opened at is the
  // start page's from then on, for whoever goes back to it.
  await test.step("a handoff the member left unread is in no entry of the tab's history", async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })

    await portal.route(isWalletListRead, async (route) => {
      await held
      await route.continue()
    })
    await portal.goto(`${portalUrl}/?open=${crypto.randomUUID()}`)
    await expect(portal.getByText('Loading your wallets…')).toBeVisible({ timeout: 20_000 })
    await expect(portal).toHaveURL(`${portalUrl}/`)
    // Nothing on the page links elsewhere until the list is read, so the tab's history takes it
    // to another page, as Forward would.
    await portal.evaluate(() => {
      history.pushState(null, '', '/new')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    release()
    await expect(portal.getByRole('heading', { name: 'New wallet' })).toBeVisible({
      timeout: 20_000,
    })
    await portal.unroute(isWalletListRead)
    await portal.goBack()
    await expect(listed).toBeVisible({ timeout: 20_000 })
    await expect(portal.getByText('has expired')).toHaveCount(0)
  })

  // The relay ends the session the tab opened with, and whoever signs in next is another account
  // as far as the portal knows: the wallet and the payment Saffron would hand over aren't theirs.
  await test.step('a handoff the page had yet to use when the session ends goes with it', async () => {
    await portal.route(isWalletListRead, async (route) => {
      await route.fulfill({ response: await route.fetch(), status: 401 })
    })
    await portal.goto(`${portalUrl}/?open=${crypto.randomUUID()}`)
    await expect(portal.getByRole('button', { name: 'Sign in with Saffron' })).toBeVisible({
      timeout: 20_000,
    })
    await portal.unroute(isWalletListRead)
    await signInWithSaffron(portal)
    await expect(listed).toBeVisible({ timeout: 20_000 })
    await expect(portal.getByText('has expired')).toHaveCount(0)
  })

  await test.step("a payment's page whose session ends opens no empty form for who signs in next", async () => {
    await portal.route(isWalletListRead, async (route) => {
      await route.fulfill({ response: await route.fetch(), status: 401 })
    })
    await portal.goto(`${portalUrl}/?draft=${crypto.randomUUID()}#${emptySecret}`)
    await expect(portal.getByRole('button', { name: 'Sign in with Saffron' })).toBeVisible({
      timeout: 20_000,
    })
    await portal.unroute(isWalletListRead)
    await signInWithSaffron(portal)
    await expect(portal.getByRole('link', { name: 'New proposal' }).first()).toBeVisible({
      timeout: 20_000,
    })
    await expect(portal).toHaveURL(overviewAddress)
    await expect(portal.getByLabel('Recipient')).toHaveCount(0)
    await expect(portal.getByTestId('draft-failed')).toHaveCount(0)
  })
})
