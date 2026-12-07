import { readFile } from 'node:fs/promises'
import { keyExpressionAt, mnemonicToSeed, networks } from '@saffron/core'
import { keyRecordAt } from '../../../packages/miniscript/test/key-records'
import { expect, launchProfile, test } from './fixtures'
import { approveIn, goBack } from './flows'
import { portalUrl } from './local-services'
import {
  addToSaffron,
  approvalFor,
  builtAddress,
  createWallet,
  expectOwnKey,
  expectWalletPage,
  inviteLink,
  openBackupWith,
  openInvite,
  openPortal,
  openSection,
  pasteKey,
  saffronOrdinalsAddress,
  shareSaffronKey,
  signInWithSaffron,
  startSaffron,
  walletIdOfPage,
  watchForWalletPage,
} from './portal-flows'
import { esploraUrl } from './regtest'

test.use({ actionTimeout: 20_000, navigationTimeout: 20_000 })

test('two members set up a 2-of-3 in the portal, and both Saffrons show the same address 0', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(240_000)

  const other = await launchProfile()
  const outsiderSeed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
  const outsider = keyExpressionAt(outsiderSeed, "m/87'/1'/0'", networks.regtest)
  const mainnetKey = keyExpressionAt(
    await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, ''),
    "m/87'/0'/0'",
    networks.mainnet,
  )

  try {
    const [firstPopup, secondPopup] = await Promise.all([
      startSaffron(context, extensionId),
      startSaffron(other.context, other.extensionId),
    ])
    const first = await context.newPage()
    const second = await other.context.newPage()

    await test.step('each member signs in to the portal with Saffron', async () => {
      await first.goto(portalUrl)
      await first.screenshot({ path: 'test-results/portal-sign-in.png' })
      await signInWithSaffron(first, 'test-results/approval-sign-in.png')
      await expect(first.getByTestId('portal-account')).toHaveText(/^Saffron [0-9a-f]{8}$/)
      await openPortal(second)
      await expect(second.getByTestId('portal-account')).not.toHaveText(
        (await first.getByTestId('portal-account').textContent()) ?? '',
      )
    })

    await test.step('template settings that make no policy leave none to create as Custom', async () => {
      await first.goto(`${portalUrl}/new`)
      await first.getByTestId('template-inheritance').click()
      await first.getByTestId('toggle-advanced').click()

      const policy = first.getByLabel('Policy', { exact: true })

      await expect(policy).toHaveValue('or(pk(Owner),and(pk(Heir),older(52560)))')
      await first.getByLabel('Wait', { exact: true }).selectOption('Other…')
      await first.getByLabel('Wait in blocks').fill('70000')
      await expect(policy).toHaveValue('')
      await expect(first.getByRole('button', { name: 'Create', exact: true })).toBeDisabled()
      await first.getByTestId('template-custom').click()
      await expect(policy).toHaveValue('')
    })

    await test.step("a template's policy takes typing without losing the field", async () => {
      await first.goto(`${portalUrl}/new`)
      await first.getByTestId('template-multisig').click()
      await first.getByTestId('toggle-advanced').click()

      const policy = first.getByLabel('Policy', { exact: true })

      await policy.focus()
      await first.keyboard.press('ControlOrMeta+A')
      await first.keyboard.type('pk(Alice)')
      await expect(policy).toBeFocused()
      await expect(policy).toHaveValue('pk(Alice)')

      // Create makes what the preview shows, so it is off for a text that compiles to nothing, and
      // until the preview is of the text as it reads now.
      const create = first.getByRole('button', { name: 'Create', exact: true })
      const problem = first.getByTestId('policy-problem')

      await expect(problem).toContainText('A Taproot wallet needs at least one script leaf')
      await expect(create).toBeDisabled()
      await policy.fill('or(pk(Alice),pk(Bob))')
      await expect(create).toBeEnabled()
      await policy.fill('or(pk(Alice),pk(Bob)')
      await expect(create).toBeDisabled()
      await expect(problem).toBeVisible()
      await expect(create).toBeDisabled()
    })

    // The engine failing says nothing of the policy, and only a change to the policy asks again.
    await test.step('a preview the engine failed is asked for again as the policy stands', async () => {
      const engine = /engine-worker/

      await first.route(engine, (route) => route.abort())
      await first.goto(`${portalUrl}/new`)

      const create = first.getByRole('button', { name: 'Create', exact: true })

      await expect(first.getByTestId('policy-problem')).toBeVisible({ timeout: 20_000 })
      await expect(create).toBeDisabled()
      await first.unroute(engine)
      await first.getByRole('button', { name: 'Try again' }).click()
      await expect(first.getByTestId('policy-problem')).toHaveCount(0, { timeout: 20_000 })
      await expect(create).toBeEnabled()
    })

    await test.step('the first member sets up a Taproot 2-of-3', async () => {
      await createWallet(first, 'Treasury')
      await first.getByTestId('toggle-setup-policy').click()
      await expect(first.getByTestId('setup-policy').getByTestId('spend-path')).toContainText(
        'Any 2 of Alice, Bob and Carol',
      )
      await first.getByTestId('toggle-setup-policy').click()
      await expect(first.getByTestId('setup-policy')).toHaveCount(0)
    })

    await test.step("each member shares a Saffron key (confirmed in one step), and one pastes a third's signed key record", async () => {
      await openInvite(second, await inviteLink(first))
      await expect(second.getByRole('heading', { name: 'Treasury' })).toBeVisible({
        timeout: 20_000,
      })

      const shared = await shareSaffronKey(first, 0, 'test-results/approval-key.png')
      const firstFingerprint = shared.slice(1, 9)

      await expect(first.getByTestId('portal-account')).toHaveText(`Saffron ${firstFingerprint}`)
      await expectOwnKey(first, 'Alice')
      await expect(second.getByTestId('slot-0')).toContainText(shared)
      await shareSaffronKey(second, 1)
      await expectOwnKey(second, 'Bob')

      // On a narrow page a key's actions take a line of their own: squeezed in beside the key they
      // cover the 16 characters members compare, where a click would claim and not copy.
      const wide = await second.evaluate(() => ({ width: innerWidth, height: innerHeight }))
      const row = second.getByTestId('slot-0')
      const claim = row.getByRole('button', { name: 'Claim key' })

      await second.setViewportSize({ width: 414, height: 800 })
      await expect(claim).toBeVisible()
      await expect(row.getByRole('button', { name: 'Rename' })).toBeVisible()

      const [tail, copy, claimed] = await Promise.all(
        [
          row.getByTestId('slot-key').locator('span').last(),
          row.getByRole('button', { name: /^Copy/ }),
          claim,
        ].map((part) => part.boundingBox()),
      )

      expect(tail && copy && tail.x + tail.width <= copy.x + copy.width).toBe(true)
      expect(tail && claimed && tail.y + tail.height <= claimed.y).toBe(true)

      await second.setViewportSize(wide)

      const again = await approvalFor(first, () =>
        first.getByTestId('slot-2').getByRole('button', { name: 'Use Saffron' }).click(),
      )

      await Promise.all([
        again.waitForEvent('close', { timeout: 20_000 }),
        approveIn(again, 'Share & confirm'),
      ])
      await expect(first.getByTestId('slot-2')).toContainText(
        'Saffron gave the key already in Alice',
      )

      const walletPageShown = await Promise.all([first, second].map(watchForWalletPage))
      const tip = `${esploraUrl}/blocks`

      // The second member's portal can't read the chain's tip as the last key lands, and builds no
      // wallet until it can.
      await second.route(tip, (route) => route.abort())
      await pasteKey(first, 2, mainnetKey)
      await expect(first.getByTestId('slot-2')).toContainText("Couldn't add this key")
      await first
        .getByLabel('Key for Carol')
        .fill(
          keyRecordAt(outsiderSeed, "m/87'/1'/0'", networks.regtest, (key) =>
            key.replace(/'/g, 'h'),
          ),
        )
      await first.getByRole('button', { name: 'Add key' }).click()
      // Once all keys are in, both portals advance straight to the step that checks and saves,
      // with no frame of the wallet's page on the way.
      await expect(first.getByTestId('setup-verify-save')).toBeVisible({ timeout: 20_000 })

      // What was collected stays in sight beside the reason the keys build nothing.
      const unbuilt = second.getByTestId('setup-build-failed')

      await expect(unbuilt).toContainText("This wallet can't be built", { timeout: 20_000 })
      await expect(second.getByTestId('setup-flow').getByTestId('slot-2')).toBeVisible()
      await expect(second.getByTestId('setup-policy')).toBeVisible()
      await second.unroute(tip)
      await unbuilt.getByRole('button', { name: 'Try again' }).click()
      await expect(second.getByTestId('setup-verify-save')).toBeVisible({ timeout: 20_000 })
      expect(await Promise.all(walletPageShown.map((shown) => shown()))).toEqual([false, false])
    })

    const ordinalsAddress =
      await test.step('both portals build the same wallet and show verify & save', async () => {
        const addresses = await Promise.all(
          [first, second].map((portal) => builtAddress(portal, 'ordinals-address')),
        )

        expect(addresses[0]).toMatch(/^bcrt1p/)
        expect(addresses[1]).toBe(addresses[0])
        expect(await builtAddress(second, 'payment-address')).toBe(
          await builtAddress(first, 'payment-address'),
        )
        // Nothing on the page shows who added a key, so verify & save asks for the members' own
        // check, with the keys to check right there.
        await expect(first.getByTestId('check-keys')).toContainText('confirm no key was swapped')
        await expect(first.getByTestId('setup-flow').getByTestId('slot-0')).toBeVisible()

        // The same keys and addresses say nothing of how many must sign, so the page that asks
        // members to verify before funding heads with who can spend, as each of their portals
        // built it.
        for (const portal of [first, second]) {
          await expect(portal.getByTestId('policy-lines')).toContainText('Any 2 of')
        }

        const [download] = await Promise.all([
          second.waitForEvent('download'),
          second.getByRole('button', { name: 'Download BSMS' }).click(),
        ])
        const lines = (await readFile((await download.path()) ?? '', 'utf8')).split('\n')

        expect(lines).toEqual([
          'BSMS 1.0',
          expect.stringMatching(/^tr\(.*\/\*\*/),
          '/0/*,/1/*',
          addresses[0],
        ])
        await first.screenshot({ path: 'test-results/portal-wallet.png', fullPage: true })

        return addresses[0] ?? ''
      })

    await test.step('the backup sets the same wallet up again under a new secret', async () => {
      const [download] = await Promise.all([
        second.waitForEvent('download'),
        second.getByRole('button', { name: 'Download backup' }).click(),
      ])
      const restored = await other.context.newPage()

      await restored.goto(portalUrl)
      await expect(restored.getByRole('main').getByRole('link', { name: 'Treasury' })).toBeVisible()
      await openBackupWith(restored, (await download.path()) ?? '', mainnetKey)
      await expect(restored.getByText("This key doesn't open the backup")).toBeVisible()
      await restored.screenshot({ path: 'test-results/portal-open-backup.png' })
      await openBackupWith(restored, (await download.path()) ?? '', outsider)
      await expect(restored.getByRole('heading', { name: 'Treasury' })).toBeVisible({
        timeout: 20_000,
      })
      expect(walletIdOfPage(restored)).not.toBe(walletIdOfPage(first))
      expect(await builtAddress(restored, 'ordinals-address')).toBe(ordinalsAddress)
      await openSection(restored, 'Settings')
      await openSection(first, 'Settings')
      await expect(restored.getByTestId('descriptor-checksum')).toHaveText(
        (await first.getByTestId('descriptor-checksum').textContent()) ?? '',
      )
      await expect(restored.getByRole('button', { name: 'Register on Ledger' })).toBeVisible()
      await restored.close()
    })

    await test.step('each member saves it to Saffron, with inline backup unlocking Receive at once', async () => {
      // First member confirms backup inline inside the approval window (no double-backup needed).
      await addToSaffron(first, ordinalsAddress, 'test-results/approval-wallet.png', true)
      // Second member skips inline backup and completes Saffron's backup-first step later.
      await addToSaffron(second, ordinalsAddress, undefined, false)

      await firstPopup.reload()
      await expect(firstPopup.getByRole('button', { name: 'Treasury' })).toBeVisible({
        timeout: 20_000,
      })
      await expect(firstPopup.getByTestId('backup-reminder')).toHaveCount(0)
      await firstPopup.getByRole('button', { name: 'Receive', exact: true }).click()
      await firstPopup.getByRole('tab', { name: 'Protected' }).click()
      await expect(firstPopup.getByTestId('receive-address')).toHaveText(ordinalsAddress, {
        timeout: 20_000,
      })

      expect(await saffronOrdinalsAddress(secondPopup, 'Treasury')).toBe(ordinalsAddress)
    })

    await test.step("Saffron's details show the script with its key names, and open the portal page", async () => {
      await goBack(firstPopup)
      await firstPopup.screenshot({ path: 'test-results/wallet-home.png' })
      await firstPopup.getByRole('button', { name: 'Wallet details' }).click()
      await expect(firstPopup.getByText('2-of-3 · Cosigned')).toBeVisible()
      await expect(firstPopup.getByText('Taproot')).toBeVisible()
      await expect(firstPopup.getByTestId('spend-path')).toContainText(
        'Any 2 of Alice, Bob and Carol',
      )
      await firstPopup.getByRole('button', { name: 'Script & descriptor' }).click()
      for (const name of ['Alice', 'Bob', 'Carol']) {
        await expect(firstPopup.getByTestId('wallet-script')).toContainText(name)
      }
      await firstPopup.getByRole('button', { name: 'Close' }).click()

      await firstPopup.getByRole('button', { name: 'Keys' }).click()
      await expect(firstPopup.getByTestId('wallet-key')).toHaveCount(3)
      await firstPopup.getByRole('button', { name: 'Close' }).click()

      const [page] = await Promise.all([
        context.waitForEvent('page'),
        firstPopup.getByRole('button', { name: 'Open in portal' }).click(),
      ])

      await expectWalletPage(page, walletIdOfPage(first))
      await firstPopup.screenshot({ path: 'test-results/wallet-details.png', fullPage: true })
      await firstPopup.getByRole('button', { name: 'Backup' }).click()
      await expect(firstPopup.getByRole('button', { name: 'Download backup' })).toBeVisible()
      await firstPopup.screenshot({ path: 'test-results/wallet-details-backup.png' })
      await firstPopup.getByRole('button', { name: 'Close' }).click()
      await page.close()
    })

    await test.step('a wallet set up again from the backup becomes the one Saffron opens', async () => {
      await openSection(first, 'Settings')

      const [download] = await Promise.all([
        first.waitForEvent('download'),
        first.getByRole('button', { name: 'Download backup' }).click(),
      ])
      const restored = await context.newPage()

      await restored.goto(portalUrl)
      await openBackupWith(restored, (await download.path()) ?? '', outsider)
      await expect(restored.getByRole('heading', { name: 'Treasury' })).toBeVisible({
        timeout: 20_000,
      })
      await openSection(restored, 'Settings')

      const approval = await approvalFor(restored, () =>
        restored.getByRole('button', { name: 'Save to Saffron' }).click(),
      )

      await expect(
        approval.getByRole('heading', { name: "Keep this wallet's invite link" }),
      ).toBeVisible()
      await approval.screenshot({
        path: 'test-results/approval-keep-page.png',
        fullPage: true,
        animations: 'disabled',
      })
      await Promise.all([
        approval.waitForEvent('close', { timeout: 20_000 }),
        approveIn(approval, 'Keep link'),
      ])
      await expect(restored.getByText('Saffron opens this page from Treasury now.')).toBeVisible()

      await firstPopup.reload()
      await firstPopup.getByRole('button', { name: 'Wallet details' }).click()

      const [page] = await Promise.all([
        context.waitForEvent('page'),
        firstPopup.getByRole('button', { name: 'Open in portal' }).click(),
      ])

      await expectWalletPage(page, walletIdOfPage(restored))
    })
  } finally {
    await other.close()
  }
})

// A numbered descriptor leaves its slots unnamed, and a key once posted stays in its slot, so a
// member names the empty ones before cosigners pick theirs.
test('a member names the empty slots of a numbered wallet while its keys are collected', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000)

  await startSaffron(context, extensionId)

  const portal = await context.newPage()

  await openPortal(portal)
  await portal.goto(`${portalUrl}/new`)
  await portal.getByLabel('Name').fill('Numbered')
  await portal.getByTestId('template-custom').click()
  await portal.getByLabel('Policy', { exact: true }).fill('wsh(sortedmulti(2,@0/**,@1/**))')
  await portal.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(portal.getByRole('heading', { name: 'Numbered' })).toBeVisible({ timeout: 20_000 })

  await shareSaffronKey(portal, 0)

  const card = portal.getByTestId('key-names')

  await expect(portal.getByTestId('setup-flow')).toBeVisible()
  await card.getByLabel('Key B').fill('Lawyer')
  await card.getByRole('button', { name: 'Save names' }).click()
  await expect(portal.getByTestId('slot-1')).toContainText('Lawyer', { timeout: 20_000 })
  await expect(portal.getByTestId('setup-flow')).toBeVisible()
})
