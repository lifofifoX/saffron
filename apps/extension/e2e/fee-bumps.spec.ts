import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import {
  approveIn,
  backUpNewMnemonic,
  expectAllAvailable,
  expectNoAlert,
  goBack,
  popupSize,
  sendBitcoin,
  setPassword,
  showInscription,
} from './flows'
import {
  fund,
  fundedOutputCount,
  inscribeText,
  inscriptionAddress,
  mine,
  randomTaprootAddress,
  transactionExists,
  transferInscription,
} from './regtest'

type Addresses = { payment: string; ordinals: string }

async function newWallet(page: Page, extensionId: string): Promise<Addresses> {
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await page.getByRole('button', { name: 'Receive' }).click()

  const payment = (await page.getByTestId('receive-address').textContent()) ?? ''

  await page.getByRole('tab', { name: 'Protected' }).click()

  const ordinals = (await page.getByTestId('receive-address').textContent()) ?? ''

  await goBack(page)

  return { payment, ordinals }
}

// From the transaction's pending row in Activity, once Esplora lists it, through its sheet and the
// bump's screen at a custom rate, to the sent screen.
async function bump(
  page: Page,
  txid: string,
  action: string,
  rate: string,
  done: string,
): Promise<string> {
  await expect.poll(() => transactionExists(txid), { timeout: 20_000 }).toBe(true)
  await page.reload()
  await page.getByRole('tab', { name: 'Activity' }).click()
  await page.getByTestId(`activity-${txid}`).click({ timeout: 20_000 })

  const sheet = page.getByRole('dialog')

  await expect(sheet.getByTitle(txid)).toBeVisible()
  await expect(sheet.getByTestId('activity-fee-rate')).toBeVisible({ timeout: 20_000 })
  await sheet.getByRole('button', { name: action }).click()
  await page.getByRole('button', { name: /^Custom/ }).click()
  await page.getByLabel('Custom fee rate in sat/vB').fill(rate)
  await page.getByRole('button', { name: 'Review' }).click()
  await expectNoAlert(page, page.getByTestId('bump-summary'))
  await approveIn(page, 'Confirm and send')
  await expectNoAlert(page, page.getByText(done))

  const bumped = (await page.getByTestId('sent-txid').textContent()) ?? ''

  await page.getByRole('button', { name: 'Done' }).click()

  return bumped
}

test('speeds up a bitcoin send, then cancels it', async ({ page, extensionId }) => {
  test.setTimeout(180_000)

  const { payment } = await newWallet(page, extensionId)
  const recipient = randomTaprootAddress()

  fund(payment, '0.01')
  await page.reload()
  await expectAllAvailable(page, '0.01BTC', { timeout: 20_000 })

  const sent = await sendBitcoin(page, recipient, '0.001')
  const spedUp = await bump(page, sent, 'Speed up', '5', 'Send sped up')

  await expect.poll(() => transactionExists(sent), { timeout: 20_000 }).toBe(false)

  const cancelled = await bump(page, spedUp, 'Cancel send', '10', 'Cancellation sent')

  await expect.poll(() => transactionExists(spedUp), { timeout: 20_000 }).toBe(false)
  mine(1)
  expect(await transactionExists(cancelled)).toBe(true)
  expect(await fundedOutputCount(recipient)).toBe(0)
  await page.reload()
  await expect(page.getByTestId('total-balance')).toHaveText(/^0\.0099\d*BTC$/, {
    timeout: 20_000,
  })
})

test('speeds up an inscription send, then cancels it back to the ordinals address', async ({
  page,
  extensionId,
}) => {
  test.setTimeout(240_000)

  const { payment, ordinals } = await newWallet(page, extensionId)
  const inscriptionId = inscribeText('Bump me', ordinals)
  const recipient = randomTaprootAddress()

  fund(payment, '0.01')
  await page.reload()
  await showInscription(page, inscriptionId)
  await page.getByTestId(`inscription-${inscriptionId}`).click()
  await page.getByRole('button', { name: 'Send inscription' }).click()
  await page.getByLabel('Recipient').fill(recipient)
  await page.getByRole('button', { name: 'Review' }).click()
  await approveIn(page, 'Confirm and send')
  await expectNoAlert(page, page.getByText('Inscription sent'))

  const sent = (await page.getByTestId('sent-txid').textContent()) ?? ''

  await page.getByRole('button', { name: 'Done' }).click()

  const spedUp = await bump(page, sent, 'Speed up', '5', 'Send sped up')

  const cancelled = await bump(page, spedUp, 'Cancel send', '10', 'Cancellation sent')

  await expect.poll(() => transactionExists(sent), { timeout: 20_000 }).toBe(false)
  await expect.poll(() => transactionExists(spedUp), { timeout: 20_000 }).toBe(false)
  mine(1)
  expect(await transactionExists(cancelled)).toBe(true)
  await expect.poll(() => inscriptionAddress(inscriptionId), { timeout: 20_000 }).toBe(ordinals)
  expect(await fundedOutputCount(recipient)).toBe(0)
})

test('speeds up an inscription coming in with a child', async ({ page, extensionId }) => {
  test.setTimeout(240_000)

  const { payment, ordinals } = await newWallet(page, extensionId)

  fund(payment, '0.01')

  const { inscriptionId, txid } = transferInscription(ordinals)
  const child = await bump(page, txid, 'Speed up', '5', 'Transaction sped up')

  expect(await transactionExists(txid)).toBe(true)
  expect(await transactionExists(child)).toBe(true)
  mine(1)
  await expect.poll(() => inscriptionAddress(inscriptionId), { timeout: 20_000 }).toBe(ordinals)
})

test('combines plain payment coins into one', async ({ page, extensionId }) => {
  test.setTimeout(180_000)

  const { payment } = await newWallet(page, extensionId)

  fund(payment, '0.002')
  fund(payment, '0.003')
  await page.reload()
  await page.getByRole('tab', { name: 'Coins' }).click()
  await expect(page.getByRole('list', { name: 'Coins' }).getByRole('listitem')).toHaveCount(2, {
    timeout: 20_000,
  })
  await page.getByRole('button', { name: 'Combine coins' }).click()
  await expect(page.getByRole('button', { name: /^Normal/ })).toContainText('sat/vB')
  await page.getByRole('button', { name: 'Review' }).click()
  await expectNoAlert(page, page.getByText('Combines 2 coins into one.'))
  await approveIn(page, 'Confirm and send')
  await expectNoAlert(page, page.getByText('Coins combined'))
  mine(1)
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('tab', { name: 'Coins' }).click()
  await expect(page.getByRole('list', { name: 'Coins' }).getByRole('listitem')).toHaveCount(1, {
    timeout: 20_000,
  })
})
