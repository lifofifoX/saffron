import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import {
  keyExpressionAt,
  memberStatement,
  mnemonicToSeed,
  networks,
  privateKeysAt,
  signLegacyMessage,
  transactionIdOf,
} from '@saffron/core'
import { analyzeWallet, loadMiniscript, type SpendPath } from '@saffron/miniscript'
import type { SaffronProvider } from '@saffron/provider'
import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { seal, walletKeys } from '../../portal/src/events/wallet-keys'
import { eventsPath } from '../../relay/src/protocol'
import { expect, launchProfile, test } from './fixtures'
import { approveIn } from './flows'
import { portalUrl, relayPort } from './local-services'
import {
  addToSaffron,
  approvalFor,
  builtAddress,
  createWallet,
  expectOwnKey,
  inviteLink,
  openInvite,
  openPortal,
  openSection,
  pasteKey,
  relaySignIn,
  shareSaffronKey,
  signInWithAddressKey,
  startSaffron,
} from './portal-flows'
import { esploraUrl, fund, mine, minerAddress, transactionExists } from './regtest'

test.use({ actionTimeout: 20_000, navigationTimeout: 20_000 })

const cosignerSeed = mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')
const strangerSeed = mnemonicToSeed(`${'abandon '.repeat(11)}about`, '')

function cosignerKey(account: number): Promise<string> {
  return cosignerSeed.then((seed) =>
    keyExpressionAt(seed, `m/87'/1'/${account}'`, networks.regtest),
  )
}

// A proposal's sheet, how the sheet says it stands, and its row in the wallet's lists.
function proposalCard(portal: Page, txid?: string) {
  return txid
    ? portal.locator(`[data-testid="proposal"][data-txid="${txid}"]`)
    : portal.getByTestId('proposal').first()
}

function proposalStatus(portal: Page) {
  return portal.getByRole('dialog').getByTestId('proposal-status')
}

function proposalRow(portal: Page, txid: string) {
  return portal.locator(`[data-testid="proposal-row"][data-txid="${txid}"]`)
}

// The wallet's page lists what waits on the member and the latest of the rest, and links to all.
async function openProposal(portal: Page, txid: string): Promise<void> {
  const row = proposalRow(portal, txid)
  const all = portal.getByRole('link', { name: /^All \d+$/ })

  await openSection(portal, 'Overview')
  await expect(row.or(all).first()).toBeVisible({ timeout: 20_000 })

  if (!(await row.isVisible())) await all.click()

  await row.getByRole('link').click()
  await expect(proposalCard(portal, txid)).toBeVisible({ timeout: 20_000 })
}

// What a proposal offers beside its one action waits in its menu, unless it is all there is.
async function openExtras(portal: Page, txid: string): Promise<void> {
  const more = proposalCard(portal, txid).getByTestId('proposal-more')

  if (await more.isVisible()) await more.click()
}

// A proposal's sheet has the button too, over the page's.
async function checkAgain(portal: Page): Promise<void> {
  const button = portal.getByRole('button', { name: 'Check again' }).last()

  await button.click()
  await expect(button).toBeEnabled()
}

// The click can land before the new read starts, so wait for what the read shows: the coins ready
// on the path, which an earlier read taken while the funding was in the mempool doesn't.
async function expectReady(portal: Page, bitcoin: string): Promise<void> {
  await openProposalForm(portal)
  await expect(portal.getByText(`${bitcoin} BTC ready`)).toBeVisible({ timeout: 20_000 })
}

async function propose(portal: Page, recipient: string, amount: string): Promise<string> {
  await openProposalForm(portal)
  await portal.getByLabel('Recipient').fill(recipient)
  await portal.getByLabel('Amount (BTC)').fill(amount)

  return submitProposal(portal, 'Propose')
}

// Max shows what it would send once there is a recipient, the coins ready less the fee, and gives
// the field back. The shared regtest's fee choices can all be one rate, so no rate is changed here.
async function expectMaximum(portal: Page, recipient: string, ready: string): Promise<void> {
  const amount = portal.getByLabel('Amount (BTC)')
  const max = portal.getByRole('button', { name: 'Max' })

  await max.click()
  await expect(amount).toHaveValue('Maximum')
  await expect(amount).toBeDisabled()
  await portal.getByLabel('Recipient').fill(recipient)
  await expect(amount).toHaveValue(/^0\.\d+$/)

  const sent = Number(await amount.inputValue())

  expect(sent).toBeLessThan(Number(ready))
  expect(sent).toBeGreaterThan(Number(ready) - 0.0001)
  await portal.locator('form').screenshot({
    path: 'test-results/portal-proposal-maximum.png',
    animations: 'disabled',
  })

  await max.click()
  await expect(amount).toBeEnabled()
  await expect(amount).toHaveValue('')
}

// Before the wallet holds a coin, Max says under the field why it has nothing to send.
async function expectNoMaximum(portal: Page, recipient: string): Promise<void> {
  await openProposalForm(portal)
  await portal.getByLabel('Recipient').fill(recipient)
  await portal.getByRole('button', { name: 'Max' }).click()
  await expect(portal.getByLabel('Amount (BTC)')).toHaveValue('Maximum')
  await expect(portal.getByLabel('Amount (BTC)')).toHaveAccessibleDescription(
    /^Insufficient funds: \d+ SATS required, 0 SATS available$/,
  )
  await portal.getByRole('button', { name: 'Cancel' }).click()
}

// New proposal has its own page, and a draft stays there until it's posted or cancelled.
async function openProposalForm(portal: Page): Promise<void> {
  await openSection(portal, 'Overview')
  await portal.getByRole('link', { name: 'New proposal' }).click()
  await expect(portal.getByRole('button', { name: 'Propose', exact: true })).toBeVisible()
}

// The form opens with the same payment at the next fee that outbids it.
async function replace(portal: Page, txid: string): Promise<string> {
  await openProposal(portal, txid)
  await openExtras(portal, txid)
  await proposalCard(portal, txid).getByRole('button', { name: 'Replace' }).click()

  return submitProposal(portal, 'Propose replacement')
}

// Posting opens the new proposal's sheet.
async function submitProposal(portal: Page, button: string): Promise<string> {
  await portal.getByRole('button', { name: button, exact: true }).click()
  // A refusal shows in the form, and fails the test with its text.
  await expect(async () => {
    const refusal = portal.locator('form').getByRole('alert')

    if ((await refusal.count()) > 0) throw new Error((await refusal.textContent()) ?? '')

    expect(new URL(portal.url()).pathname).toMatch(/\/proposals\/[0-9a-f]{64}\/\d+$/)
  }).toPass({ timeout: 20_000 })
  await expect(proposalStatus(portal)).toHaveText(/^Needs \d more: /, { timeout: 20_000 })

  return (await proposalCard(portal).getAttribute('data-txid')) ?? ''
}

async function signWithSaffron(portal: Page, txid: string, screenshot?: string): Promise<void> {
  await openProposal(portal, txid)

  const approval = await approvalFor(portal, () =>
    proposalCard(portal, txid).getByRole('button', { name: 'Sign with Saffron' }).click(),
  )

  await expect(approval.getByTestId('approval-txid')).toHaveText(txid, { timeout: 20_000 })

  if (screenshot) {
    await approval.screenshot({ path: screenshot, fullPage: true, animations: 'disabled' })
  }

  await Promise.all([
    approval.waitForEvent('close', { timeout: 20_000 }),
    approveIn(approval, 'Sign'),
  ])
}

async function broadcast(portal: Page, txid: string): Promise<void> {
  await openProposal(portal, txid)

  const card = proposalCard(portal, txid)

  await expect(proposalStatus(portal)).toHaveText('Ready to broadcast', { timeout: 20_000 })
  // Nothing is left to sign, so Broadcast leads and the file waits in the menu beside it.
  await card.getByTestId('proposal-more').click()
  await expect(card.getByRole('button', { name: 'Download PSBT' })).toBeVisible()
  await card.getByTestId('proposal-more').click()
  await card.getByRole('button', { name: 'Broadcast' }).click()
  await expect(proposalStatus(portal)).toHaveText('Broadcast, waiting for a block', {
    timeout: 20_000,
  })
}

async function expectConfirmed(portal: Page, txid: string): Promise<void> {
  await openProposal(portal, txid)
  await checkAgain(portal)
  await expect(proposalStatus(portal)).toHaveText(/^Confirmed in block/, { timeout: 20_000 })
}

type WalletSocket = {
  walletId: string
  author: string
  post: (event: unknown) => Promise<void>
  close: () => void
}

// Someone signed in by an address who skips the portal's checks and posts straight to the relay.
async function joinWallet(invite: string, seed: Uint8Array): Promise<WalletSocket> {
  const keys = await walletKeys(decodeURIComponent(new URL(invite).hash.slice(1)))
  const { account, session } = await relaySignIn(seed)
  const socket = new WebSocket(`ws://127.0.0.1:${relayPort}${eventsPath(keys.walletId)}`)
  const answer = (type: 'ready' | 'message') =>
    new Promise<{ author?: string }>((resolve, reject) => {
      const listener = (message: MessageEvent) => {
        const received = JSON.parse(String(message.data)) as {
          type: string
          message?: string
          author?: string
        }

        if (received.type === 'error') reject(new Error(received.message))
        if (received.type !== type) return

        socket.removeEventListener('message', listener)
        resolve(received)
      }

      socket.addEventListener('message', listener)
    })

  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }))

  const ready = answer('ready')

  socket.send(JSON.stringify({ type: 'join', token: keys.token, after: 0, account, session }))

  // Only the relay knows the account's author in the wallet, and names it once joined.
  const { author } = await ready

  if (!author) throw new Error('The relay named no author')

  return {
    walletId: keys.walletId,
    author,
    post: async (event) => {
      const posted = answer('message')

      socket.send(JSON.stringify({ type: 'post', body: await seal(keys, event) }))
      await posted
    },
    close: () => socket.close(),
  }
}

// The statement the portal asks a member to sign, signed by the key's own account-level key.
async function proveSlot(socket: WalletSocket, seed: Uint8Array, slot: number, path: string) {
  const [privateKey] = privateKeysAt(seed, [path]).values()

  if (!privateKey) throw new Error('No key at the path')

  const statement = memberStatement({
    portal: portalUrl,
    walletId: socket.walletId,
    author: socket.author,
    slot,
  })

  await socket.post({ kind: 'member', slot, signature: signLegacyMessage(statement, privateKey) })
}

function protectedSpend(funding: string, index: number, value: bigint) {
  const unsigned = new Transaction({ version: 2, lockTime: 0 })

  unsigned.addInput({ txid: funding, index, sequence: 0xfffffffd })
  unsigned.addOutputAddress(minerAddress('bech32m'), value, networks.regtest.addressFormat)

  const transaction = hex.encode(unsigned.unsignedTx)

  return { transaction, txid: transactionIdOf(transaction) }
}

async function firstSpendPath(portal: Page): Promise<SpendPath> {
  await openSection(portal, 'Settings')
  loadMiniscript(
    readFileSync(
      new URL('../../../packages/miniscript/wasm/saffron_miniscript_bg.wasm', import.meta.url),
    ),
  )

  const descriptor = (await portal.getByTestId('descriptor').textContent()) ?? ''
  const [path] = analyzeWallet(descriptor, 'regtest').paths

  if (!path) throw new Error('The wallet has no spend path')

  return path
}

async function outputOf(txid: string, address: string): Promise<number> {
  const transaction = (await (await fetch(`${esploraUrl}/tx/${txid}`)).json()) as {
    vout: { scriptpubkey_address?: string }[]
  }

  return transaction.vout.findIndex((output) => output.scriptpubkey_address === address)
}

test('two Saffrons cosign a Taproot 2-of-3, and refuse a proposal that spends the ordinals address', async ({
  context,
  extensionId,
}, testInfo) => {
  test.setTimeout(360_000)

  const other = await launchProfile()

  try {
    await Promise.all([
      startSaffron(context, extensionId),
      startSaffron(other.context, other.extensionId),
    ])

    const first = await context.newPage()
    const second = await other.context.newPage()

    const { ordinals, payment } = await test.step('set up the wallet', async () => {
      await openPortal(first)
      await openPortal(second)
      await createWallet(first, 'Treasury')
      await openInvite(second, await inviteLink(first))
      await expect(second.getByRole('heading', { name: 'Treasury' })).toBeVisible({
        timeout: 20_000,
      })
      await shareSaffronKey(first, 0)
      await shareSaffronKey(second, 1)
      await pasteKey(first, 2, await cosignerKey(0))

      const addresses = {
        ordinals: await builtAddress(first, 'ordinals-address'),
        payment: await builtAddress(first, 'payment-address'),
      }

      await addToSaffron(first, addresses.ordinals)
      await addToSaffron(second, addresses.ordinals)

      return addresses
    })

    const ordinalsFunding =
      await test.step('receive bitcoin, some of it at the ordinals address', async () => {
        fund(payment, '0.3')

        const funding = fund(ordinals, '0.001')

        await openSection(first, 'Overview')
        await checkAgain(first)
        await expect(first.getByTestId('wallet-coins')).toHaveText('2 coins', { timeout: 20_000 })
        await expect(first.getByTestId('total-balance')).toHaveText(/^0\.301\s*BTC$/)
        await expectReady(first, '0.3')

        return funding
      })

    const { txid, refused, path } =
      await test.step("one member proposes, and a stranger's proposal and cancel count for nothing", async () => {
        const proposed = await propose(first, minerAddress('bech32m'), '0.1')
        const index = await outputOf(ordinalsFunding, ordinals)
        const invite = await inviteLink(first)
        const path = await firstSpendPath(first)
        const strangers = protectedSpend(ordinalsFunding, index, 80_000n)
        const stranger = await joinWallet(invite, await strangerSeed)
        const cosigner = await joinWallet(invite, await cosignerSeed)

        await openProposal(first, proposed)

        await first.screenshot({
          path: testInfo.outputPath('portal-proposal.png'),
          animations: 'disabled',
        })
        await stranger.post({ kind: 'proposal', transaction: strangers.transaction, path })
        await stranger.post({ kind: 'cancel', txid: proposed })
        stranger.close()

        // A member's proposal posted after them shows once the stranger's have arrived.
        const members = protectedSpend(ordinalsFunding, index, 90_000n)

        await proveSlot(cosigner, await cosignerSeed, 2, "m/87'/1'/0'")
        await cosigner.post({ kind: 'proposal', transaction: members.transaction, path })
        cosigner.close()
        await openSection(first, 'Overview')
        await expect(proposalRow(first, members.txid).getByTestId('proposal-status')).toContainText(
          'Not valid: Input 0 is protected',
          { timeout: 20_000 },
        )
        await expect(proposalRow(first, strangers.txid)).toHaveCount(0)
        // A row says only that it waits on the member, and the sheet who else can sign.
        await expect(proposalRow(first, proposed).getByTestId('proposal-status')).toHaveText(
          'Needs your signature',
        )
        await first.screenshot({
          path: testInfo.outputPath('portal-proposals.png'),
          fullPage: true,
        })

        return { txid: proposed, refused: members, path }
      })

    await test.step("Saffron won't sign a proposal that spends the ordinals address", async () => {
      let answer: Promise<string> = Promise.resolve('')
      const approval = await approvalFor(first, async () => {
        answer = first.evaluate(
          (request) =>
            (window as unknown as { saffron: SaffronProvider }).saffron
              .signMiniscriptTransaction({ network: 'regtest', ...request })
              .then(
                () => 'signed',
                (error: Error) => error.message,
              ),
          { transaction: refused.transaction, path },
        )
      })

      await expect(approval.getByText('Input 0 is protected')).toBeVisible({ timeout: 20_000 })
      await expect(approval.getByRole('button', { name: 'Sign', exact: true })).toBeDisabled()
      await approval.screenshot({
        path: testInfo.outputPath('approval-refused.png'),
        animations: 'disabled',
      })
      // Closing the window refuses the request and tells the site why.
      await approval.close()
      expect(await answer).toContain('Input 0 is protected')
      // An invalid proposal holds nothing, so there is nothing to cancel.
      await openProposal(first, refused.txid)
      await openExtras(first, refused.txid)
      await expect(
        proposalCard(first, refused.txid).getByRole('button', { name: 'Cancel proposal' }),
      ).toHaveCount(0)
    })

    await test.step('both Saffrons sign it, and the second sees it wait on them', async () => {
      await signWithSaffron(first, txid, testInfo.outputPath('approval-transaction.png'))
      await expect(proposalCard(first, txid).getByTestId('proposal-signers')).toHaveText(
        'Alice (you)',
        { timeout: 20_000 },
      )
      await openProposal(second, txid)
      await expect(proposalStatus(second)).toHaveText('Needs 1 more: Bob (you) or Carol', {
        timeout: 20_000,
      })
      // The bar counts the wallets that wait on this account, on any page but the start page.
      await expect(second.getByTestId('waiting-wallets')).toHaveText('1 needs you')

      const home = await other.context.newPage()
      const summary = home
        .getByTestId('wallet-row')
        .filter({ hasText: 'Treasury' })
        .getByTestId('wallet-summary')

      await home.goto(portalUrl)
      await expect(summary).toContainText('Needs your signature', { timeout: 30_000 })
      await expect(summary).toContainText(/0\.301\d*BTC/)
      // A wallet the account can act on leads the list.
      await expect(home.getByTestId('waiting-list').getByTestId('wallet-row')).toContainText(
        'Treasury',
      )
      await expect(home.getByTestId('waiting-wallets')).toHaveCount(0)
      await home.screenshot({ path: testInfo.outputPath('portal-home.png') })
      await signWithSaffron(second, txid)
      await expect(second.getByTestId('waiting-wallets')).toHaveCount(0, { timeout: 20_000 })
      await home.reload()
      await expect(summary).toContainText('Ready to broadcast', { timeout: 30_000 })
      await expect(summary).not.toContainText('Needs your signature')
      await home.close()
    })

    await test.step('both broadcast it', async () => {
      await broadcast(first, txid)
      await broadcast(second, txid)
    })

    const bump = await test.step('while it waits for a block, both sign a fee bump', async () => {
      const replacement = await replace(first, txid)

      await openProposal(second, replacement)
      await expect(proposalStatus(second)).toHaveText(
        'Needs 2 more: any 2 of Alice, Bob (you) and Carol',
        { timeout: 20_000 },
      )
      await signWithSaffron(first, replacement)
      await signWithSaffron(second, replacement)

      return replacement
    })

    await test.step('the bump replaces it in the mempool, and both see the bump confirm', async () => {
      await broadcast(first, bump)
      await openProposal(second, txid)
      await checkAgain(second)
      await expect(proposalStatus(second)).toHaveText(/^Replaced by/, { timeout: 20_000 })
      mine(1)
      await expectConfirmed(first, bump)
      await expectConfirmed(second, bump)
      expect(await transactionExists(bump)).toBe(true)
      expect(await transactionExists(txid)).toBe(false)
    })
  } finally {
    await other.close()
  }
})

// Any holder of the link fills an empty slot, and its event says where the key came from.
test("a wallet whose keys a link holder posts as a backup's still stops on Verify & save", async ({
  context,
}) => {
  test.setTimeout(120_000)

  const portal = await context.newPage()

  await signInWithAddressKey(portal, await strangerSeed)
  await createWallet(portal, 'Treasury')

  const holder = await joinWallet(await inviteLink(portal), await cosignerSeed)

  try {
    for (const slot of [0, 1, 2]) {
      await holder.post({ kind: 'key', slot, key: await cosignerKey(slot), source: 'backup' })
    }
  } finally {
    holder.close()
  }

  await expect(portal.getByTestId('setup-verify-save')).toBeVisible({ timeout: 20_000 })
  await expect(portal.getByTestId('wallet-page')).toHaveCount(0)
  await portal.getByRole('button', { name: 'Continue to wallet' }).click()
  await expect(portal.getByTestId('wallet-page')).toBeVisible()
})

test('Saffron and a PSBT file cosign a SegWit v0 2-of-3', async ({
  context,
  extensionId,
}, testInfo) => {
  test.setTimeout(240_000)

  await startSaffron(context, extensionId)

  const portal = await context.newPage()

  await test.step('set up the wallet with two pasted keys, and prove the Saffron one', async () => {
    await openPortal(portal)
    await createWallet(portal, 'Reserve', 'SegWit v0')
    await shareSaffronKey(portal, 0)
    await pasteKey(portal, 1, await cosignerKey(0))
    await pasteKey(portal, 2, await cosignerKey(1))
    await addToSaffron(portal, await builtAddress(portal, 'ordinals-address'))
  })

  await test.step('another browser profile signs in with an address and builds the same wallet', async () => {
    const other = await launchProfile()

    try {
      const page = await other.context.newPage()
      const address = await signInWithAddressKey(page, await cosignerSeed)

      await expect(page.getByTestId('portal-account')).toHaveText(
        `${address.slice(0, 8)}…${address.slice(-6)}`,
      )
      await page.screenshot({ path: testInfo.outputPath('portal-address-sign-in.png') })
      await openInvite(page, await inviteLink(portal))

      for (const address of ['ordinals-address', 'payment-address']) {
        expect(await builtAddress(page, address)).toBe(await builtAddress(portal, address))
      }

      // With no Saffron or Ledger, its wallet proves Bob's key by signing a PSBT that spends nothing.
      const card = page.getByTestId('member-proof')

      await card.getByLabel('Your key').selectOption({ label: 'Bob' })

      const [download] = await Promise.all([
        page.waitForEvent('download'),
        card.getByRole('button', { name: 'Download proof PSBT' }).click(),
      ])
      const proof = Transaction.fromPSBT(new Uint8Array(readFileSync(await download.path())), {
        allowUnknownOutputs: true,
      })
      const [receiveKey] = privateKeysAt(await cosignerSeed, ["m/87'/1'/0'/0/0"]).values()
      const signedProof = testInfo.outputPath('signed-proof.psbt')

      if (!receiveKey) throw new Error('No cosigner key')

      expect(download.suggestedFilename()).toBe('reserve-proof-1.psbt')
      proof.signIdx(receiveKey, 0)
      writeFileSync(signedProof, proof.toPSBT())
      await page.screenshot({ path: testInfo.outputPath('portal-proof-psbt.png') })
      await card.getByLabel('Add signed proof').setInputFiles(signedProof)
      await expect(card).toHaveCount(0, { timeout: 20_000 })
      await openSection(page, 'Overview')
      await expectOwnKey(page, 'Bob')
    } finally {
      await other.close()
    }
  })

  const txid = await test.step('propose a send and sign it with Saffron', async () => {
    await expectNoMaximum(portal, minerAddress('bech32'))
    fund(await builtAddress(portal, 'payment-address'), '0.2')
    await openSection(portal, 'Overview')
    await checkAgain(portal)
    await expect(portal.getByTestId('wallet-coins')).toHaveText('1 coin', { timeout: 20_000 })
    await expect(portal.getByTestId('total-balance')).toHaveText(/^0\.2\s*BTC$/)
    await expectReady(portal, '0.2')
    await expectMaximum(portal, minerAddress('bech32'), '0.2')

    const proposed = await propose(portal, minerAddress('bech32'), '0.05')

    await signWithSaffron(portal, proposed)
    await expect(proposalCard(portal, proposed).getByTestId('proposal-signers')).toHaveText(
      'Alice (you)',
      { timeout: 20_000 },
    )

    return proposed
  })

  await test.step('a cosigner signs the PSBT file elsewhere, and it comes back in', async () => {
    await openProposal(portal, txid)

    await openExtras(portal, txid)

    const [download] = await Promise.all([
      portal.waitForEvent('download'),
      proposalCard(portal, txid).getByRole('button', { name: 'Download PSBT' }).click(),
    ])
    const psbt = Transaction.fromPSBT(new Uint8Array(readFileSync(await download.path())))
    const [privateKey] = privateKeysAt(await cosignerSeed, ["m/87'/1'/0'/0/1"]).values()
    const signedPath = testInfo.outputPath('signed.psbt')

    if (!privateKey) throw new Error('No cosigner key')

    psbt.signIdx(privateKey, 0)
    writeFileSync(signedPath, psbt.toPSBT())
    await proposalCard(portal, txid).getByLabel('Add signed PSBT').setInputFiles(signedPath)
    await expect(proposalCard(portal, txid).getByTestId('proposal-signers')).toHaveText(
      'Alice (you), Bob',
      { timeout: 20_000 },
    )
  })

  await test.step('broadcast it, and see it confirm', async () => {
    await broadcast(portal, txid)
    mine(1)
    await expectConfirmed(portal, txid)
  })
})
