import { SpeculosDevice } from '../../../packages/ledger/test/speculos-device'
import { installFakeLedgerHid, speculosExchange } from './fake-ledger-hid'
import { expect, test } from './fixtures'
import {
  approveIn,
  expectFeeRate,
  expectNoAlert,
  goBack,
  pickAddressOption,
  popupSize,
  setPassword,
  showInscription,
} from './flows'
import {
  fund,
  inscribeText,
  inscriptionAddress,
  mine,
  randomTaprootAddress,
  transactionExists,
} from './regtest'

const speculosUrl = process.env.LEDGER_SPECULOS_URL ?? ''
const signingTimeout = 120_000

test.skip(!speculosUrl, 'Runs with pnpm test:ledger, which starts Speculos')

test('a Ledger wallet connects in a tab, shows its address and signs sends on regtest', async ({
  context,
  page,
  extensionId,
}) => {
  test.setTimeout(400_000)

  const device = new SpeculosDevice(speculosUrl)

  await context.exposeFunction('speculosExchange', (apdu: string) =>
    speculosExchange(speculosUrl, apdu),
  )
  await context.addInitScript(installFakeLedgerHid)
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)

  await test.step('connect the Ledger in a tab', async () => {
    const opened = context.waitForEvent('page')

    await page.getByRole('button', { name: 'Connect a Ledger' }).click()

    const tab = await opened

    await tab.getByLabel('Wallet name').fill('Nano')
    await tab.getByRole('button', { name: 'Connect Ledger' }).click()
    await setPassword(tab)
    await expect(tab.getByRole('button', { name: 'Receive', exact: true })).toBeVisible({
      timeout: 20_000,
    })
    await tab.close()
    await page.reload()
  })

  const { inscriptionId } = await test.step('show both addresses on the Ledger', async () => {
    await page.getByRole('button', { name: 'Receive', exact: true }).click()

    const paymentAddress = (await page.getByTestId('receive-address').textContent()) ?? ''

    await device.approving(async () => {
      await page.getByRole('button', { name: 'Show on Ledger' }).click()
      await expectNoAlert(
        page,
        page.getByText('Your Ledger shows the same address.'),
        signingTimeout,
      )
    })
    await page.getByRole('tab', { name: 'Protected' }).click()

    const ordinalsAddress = (await page.getByTestId('receive-address').textContent()) ?? ''

    await device.approving(async () => {
      await page.getByRole('button', { name: 'Show on Ledger' }).click()
      await expectNoAlert(
        page,
        page.getByText('Your Ledger shows the same address.'),
        signingTimeout,
      )
    })

    // An added protected address is shown from its own index on the Taproot chain.
    await page.getByTestId('protected-address-place').click()
    await page.getByRole('button', { name: 'New address' }).click()
    await expect(page.getByTestId('receive-address')).not.toHaveText(ordinalsAddress)
    await device.approving(async () => {
      await page.getByRole('button', { name: 'Show on Ledger' }).click()
      await expectNoAlert(
        page,
        page.getByText('Your Ledger shows the same address.'),
        signingTimeout,
      )
    })
    await page.getByTestId('protected-address-place').click()
    await pickAddressOption(page, 2, 'Remove')
    await goBack(page)
    await expect(page.getByTestId('receive-address')).toHaveText(ordinalsAddress)
    fund(paymentAddress, '0.002')

    return { inscriptionId: inscribeText('Signed on a Ledger', ordinalsAddress) }
  })

  await test.step('sign an inscription send in two passes', async () => {
    const recipient = randomTaprootAddress()

    await goBack(page)
    await page.reload()
    await showInscription(page, inscriptionId)
    await page.getByTestId(`inscription-${inscriptionId}`).click()
    await page.getByRole('button', { name: 'Send inscription' }).click()
    await page.getByLabel('Recipient').fill(recipient)
    await expectFeeRate(page)
    await page.getByRole('button', { name: 'Review' }).click()
    await device.approving(async () => {
      await approveIn(page, 'Sign on Ledger')
      await expect(page.getByText(/^Approve on your Ledger, 1 of 2/)).toBeVisible()
      await expect(page.getByText(/^Approve on your Ledger, 2 of 2/)).toBeVisible({
        timeout: signingTimeout,
      })
      await expectNoAlert(page, page.getByText('Inscription sent'), signingTimeout)
    })
    mine(1)
    await expect.poll(() => inscriptionAddress(inscriptionId), { timeout: 20_000 }).toBe(recipient)
    await page.getByRole('button', { name: 'Done' }).click()
  })

  await test.step('sign a payment with change in one pass', async () => {
    await page.reload()
    await page.getByRole('button', { name: 'Send' }).click()
    await page.getByLabel('Recipient').fill(randomTaprootAddress())
    await page.getByLabel('Amount (BTC)').fill('0.0005')
    await expectFeeRate(page)
    await page.getByRole('button', { name: 'Review' }).click()
    await device.approving(async () => {
      await approveIn(page, 'Sign on Ledger')
      await expectNoAlert(page, page.getByText('Bitcoin sent'), signingTimeout)
    })

    const txid = (await page.getByTestId('sent-txid').textContent()) ?? ''

    expect(await transactionExists(txid)).toBe(true)
  })
})
