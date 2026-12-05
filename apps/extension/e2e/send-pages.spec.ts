import type { Page } from '@playwright/test'
import { scrollToEndMessage } from '../src/ui/hooks/review-end'
import { expect, test } from './fixtures'
import {
  backUpNewMnemonic,
  expectAllAvailable,
  expectFeeRate,
  goBack,
  homeScrollArea,
  homeScrollTop,
  popupSize,
  setPassword,
} from './flows'
import { fund, minerAddress } from './regtest'

// Review says to scroll while its end is off screen, in a line that takes room from the review.
// Chrome reports a resize whose handling resizes what it watches as an error of the page, and the
// profile fails a test whose pages raised one. The popup is one size, so there the review itself
// grows past its area, as a review does when a warning joins it, and shrinks again.
async function growReviewPastItsEnd(page: Page): Promise<void> {
  const recipient = page.getByTestId('review-recipient')
  const scrollLine = page.getByText(scrollToEndMessage('send'))

  await expect(scrollLine).toHaveCount(0)
  await recipient.evaluate((element) => {
    element.style.paddingBottom = '800px'
  })
  await expect(scrollLine).toBeVisible()
  await recipient.evaluate((element) => {
    element.style.paddingBottom = ''
  })
  await expect(scrollLine).toHaveCount(0)
}

// The side panel is as tall as its window and opens on the send under way, so its Review is shrunk
// until it says to scroll, and grown again.
async function resizeReviewPastItsEnd(page: Page, extensionId: string): Promise<void> {
  const sidePanel = await page.context().newPage()
  const scrollLine = sidePanel.getByText(scrollToEndMessage('send'))

  await sidePanel.setViewportSize({ ...popupSize, height: 1000 })
  await sidePanel.goto(`chrome-extension://${extensionId}/sidepanel.html`)
  await expect(sidePanel.getByRole('heading', { name: 'Review' })).toBeVisible()
  await expect(scrollLine).toHaveCount(0)
  await sidePanel.setViewportSize({ ...popupSize, height: 220 })
  await expect(scrollLine).toBeVisible()
  await sidePanel.setViewportSize({ ...popupSize, height: 1000 })
  await expect(scrollLine).toHaveCount(0)
  await sidePanel.close()
}

test("Receive and Send are pages of their own: Back leaves them, and Review's cancels the send", async ({
  page,
  extensionId,
}) => {
  const recipient = minerAddress('bech32')
  const amount = page.getByLabel('Amount (BTC)')

  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)

  await test.step("Receive takes Home's place, and Back brings Home back, which syncs", async () => {
    await page.getByRole('button', { name: 'Receive' }).click()
    await expect(page.getByRole('heading', { name: 'Receive' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByTestId('total-balance')).toBeHidden()
    fund((await page.getByTestId('receive-address').textContent()) ?? '', '0.1')
    await goBack(page)
    await expectAllAvailable(page, '0.1BTC', { timeout: 20_000 })
  })

  await test.step('Send shows the recipient and amount together, with Review at the bottom', async () => {
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByLabel('Recipient')).toBeFocused()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(amount).toBeVisible()
    await amount.fill('0.01')
    await page.getByLabel('Recipient').fill(recipient)
    await expect(page.getByLabel('Recipient')).toBeFocused()

    const review = await page.getByRole('button', { name: 'Review' }).boundingBox()

    if (!review) throw new Error('Send shows no Review')

    expect(review.y + review.height).toBeGreaterThan(popupSize.height - 24)

    await page.getByLabel('Recipient').fill('')
    await expect(page.getByRole('button', { name: 'Review' })).toBeDisabled()
    await expect(amount).toHaveValue('0.01')
    await goBack(page)
    await expectAllAvailable(page, '0.1BTC')
  })

  await test.step('Back on Review cancels it and returns to the filled form', async () => {
    await page.getByRole('button', { name: 'Send' }).click()
    await expect(page.getByLabel('Recipient')).toHaveValue('')
    await page.getByLabel('Recipient').fill(recipient)
    await amount.fill('0.01')
    await expectFeeRate(page)
    await page.getByRole('button', { name: 'Review' }).click()
    await expect(page.getByTestId('review-recipient')).toHaveText(recipient)
    await growReviewPastItsEnd(page)
    await resizeReviewPastItsEnd(page, extensionId)
    await goBack(page)
    await expect(page.getByRole('heading', { name: 'Send bitcoin' })).toBeVisible()
    await expect(amount).toHaveValue('0.01')
    await goBack(page)
    await expectAllAvailable(page, '0.1BTC')
  })

  await test.step('Home comes back scrolled to where it was left, from Receive and from Send', async () => {
    // The side panel is as tall as its window, and in one this short Home scrolls.
    await page.setViewportSize({ ...popupSize, height: 320 })
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`)
    await expectAllAvailable(page, '0.1BTC')
    await homeScrollArea(page).evaluate((area) => area.scrollTo(0, area.scrollHeight))

    const left = await homeScrollTop(page)

    expect(left).toBeGreaterThan(0)

    for (const opened of ['Receive', 'Send']) {
      await page.getByRole('button', { name: opened, exact: true }).click()
      await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
      await goBack(page)
      await expect(page.getByTestId('total-balance')).toBeVisible()
      expect(await homeScrollTop(page)).toBe(left)
    }
  })
})
