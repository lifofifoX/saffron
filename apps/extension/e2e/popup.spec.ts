import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { backUpNewMnemonic, goBack, openSettings, popupSize, setPassword } from './flows'
import { fund, fundUnmined, mine, minerAddress, transactionExists } from './regtest'

const darkCanvas = 'rgb(35, 27, 37)'
const lightCanvas = 'rgb(243, 241, 233)'

test('opens on the welcome screen without a wallet', async ({ page, extensionId }) => {
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)

  await expect(page.getByRole('heading', { name: 'Saffron' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Import recovery phrase' })).toBeVisible()
})

// A name spilled over the next button would pick the other choice when pressed.
test('a row of choices keeps long names inside their buttons', async ({ page, extensionId }) => {
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/design.html`)

  const names = page.getByRole('group', { name: 'Recovery phrase' }).getByRole('button')

  await expect(names).toHaveCount(2)
  expect(
    await names.evaluateAll((buttons) =>
      buttons.map((button) => {
        const label = document.createRange()

        label.selectNodeContents(button)

        const text = label.getBoundingClientRect()
        const box = button.getBoundingClientRect()

        return text.left >= box.left && text.right <= box.right
      }),
    ),
  ).toEqual([true, true])
})

test('renders wallet text in the bundled Instrument Sans', async ({ page, extensionId }) => {
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  const heading = page.getByRole('heading', { name: 'Saffron' })

  await expect(heading).toHaveCSS('font-family', /^"Instrument Sans Variable"/)
  expect(
    await heading.evaluate(async () => {
      await document.fonts.ready
      return [...document.fonts].some(
        (face) => face.family.includes('Instrument Sans Variable') && face.status === 'loaded',
      )
    }),
  ).toBe(true)
})

test("selects text in the theme's accent, as the primary button is", async ({
  page,
  extensionId,
}) => {
  await page.goto(`chrome-extension://${extensionId}/popup.html`)

  const selected = await page
    .getByRole('heading', { name: 'Saffron' })
    .evaluate((heading) => getComputedStyle(heading, '::selection').backgroundColor)

  await expect(page.getByRole('button', { name: 'Create a new wallet' })).toHaveCSS(
    'background-color',
    selected,
  )
})

type Parts = { available: string; pending: string; protected: string }

// A new wallet with all three parts of a balance: bitcoin to spend, a payment not yet mined, and
// bitcoin on the ordinals address.
async function openWalletWith(page: Page, extensionId: string, parts: Parts): Promise<void> {
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await page.getByRole('button', { name: 'Receive' }).click()

  const paymentAddress = (await page.getByTestId('receive-address').textContent()) ?? ''

  fund(paymentAddress, parts.available)
  await page.getByRole('tab', { name: 'Protected' }).click()
  await expect(page.getByTestId('receive-address')).toContainText('bcrt1p')
  fund((await page.getByTestId('receive-address').textContent()) ?? '', parts.protected)

  const unmined = fundUnmined(paymentAddress, parts.pending)

  await expect.poll(() => transactionExists(unmined), { timeout: 20_000 }).toBe(true)
  await goBack(page)
  await page.reload()
  await expect(page.getByTestId('pending-balance')).toHaveText(parts.pending, { timeout: 20_000 })
}

// An amount is measured as drawn: whole means its text lies in its own box, and that box in the
// amount's card.
function whole(amount: HTMLElement): boolean {
  const text = document.createRange()

  text.selectNodeContents(amount)

  const drawn = text.getBoundingClientRect()
  const box = amount.getBoundingClientRect()
  const card = (
    amount.closest('[data-testid="amount-card"]') as HTMLElement
  ).getBoundingClientRect()
  const within = (inner: DOMRect, outer: DOMRect) =>
    inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5

  return within(drawn, box) && within(box, card)
}

// An input's text starts inside its border and padding. Measure that edge against the label and
// its hint, and check the full value can be read beside (or above) Max. The border is read from
// the style: Chrome 159 counts this input's padding in clientLeft too.
function alignedAmount(input: HTMLInputElement): boolean {
  const box = input.getBoundingClientRect()
  const style = getComputedStyle(input)
  const left =
    box.left + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft)
  const label = input.labels?.[0]
  const hint = document.getElementById(input.getAttribute('aria-describedby') ?? '')
  const max = input.closest('.send-amount')?.querySelector('button')?.getBoundingClientRect()

  if (!label || !hint || !max) return false

  return (
    Math.abs(label.getBoundingClientRect().left - left) < 1 &&
    Math.abs(hint.getBoundingClientRect().left - left) < 1 &&
    input.scrollWidth <= input.clientWidth + 1 &&
    (box.right <= max.left + 1 || box.bottom <= max.top + 1)
  )
}

// The balance's parts are a cell each under the total. Amounts to the sat under ten bitcoin, the
// longest most wallets show, share one row.
test('shows three parts of a balance to the sat on one row', async ({ page, extensionId }) => {
  const parts = { available: '0.04321987', pending: '0.00123456', protected: '0.00000546' }

  await openWalletWith(page, extensionId, parts)

  const tops = new Set<number>()

  for (const [part, amount] of Object.entries(parts)) {
    const shown = page.getByTestId(`${part}-balance`)

    await expect(shown).toHaveText(amount)
    expect(await shown.evaluate(whole)).toBe(true)
    tops.add((await shown.boundingBox())?.y ?? Number.NaN)
  }

  expect(tops.size).toBe(1)
})

// Here the three are too long to share a row, and the total is long enough to be set smaller.
test('shows the whole amount on Home and Review in a narrow side panel', async ({
  page,
  extensionId,
}) => {
  const parts = { available: '12.34567891', pending: '23.45678912', protected: '123.45678912' }

  await openWalletWith(page, extensionId, parts)
  await expect(page.getByTestId('total-balance')).toHaveText('159.25925715BTC')

  for (const [part, amount] of Object.entries(parts)) {
    const shown = page.getByTestId(`${part}-balance`)

    await expect(shown).toHaveText(amount)
    expect(await shown.evaluate(whole)).toBe(true)
  }

  // The ring of a slow sync turns where the total ends, 12 px wide, and the total's row holds it.
  const ringFits = await page
    .getByRole('region', { name: 'Balance' })
    .getByRole('status')
    .evaluate((ring) => {
      const row = (ring.parentElement as HTMLElement).getBoundingClientRect()

      return ring.getBoundingClientRect().left + 12 <= row.right
    })

  expect(ringFits).toBe(true)

  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`)
  await page.setViewportSize({ width: 260, height: popupSize.height })
  const total = page.getByTestId('total-balance')

  await expect(total).toHaveText('159.25925715BTC')
  expect(await total.evaluate(whole)).toBe(true)
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByLabel('Recipient').fill(minerAddress('bech32'))

  const field = page.getByLabel('Amount (BTC)')
  const max = page.getByRole('button', { name: 'Max' })
  await field.fill('12345678.12345678')
  await expect(field).toBeFocused()
  expect(await field.evaluate(alignedAmount)).toBe(true)

  await max.click()
  await expect(field).toHaveValue(/^12\.\d+$/)
  expect(await field.evaluate(alignedAmount)).toBe(true)

  for (const theme of ['dark', 'light']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme
    }, theme)
    const accent = await max.evaluate((button) => {
      const selection = getComputedStyle(button, '::selection')
      return { fill: selection.backgroundColor, text: selection.color }
    })
    await expect(max).toHaveCSS('background-color', accent.fill)
    await expect(max).toHaveCSS('color', accent.text)
  }
  await max.click()

  for (const amount of ['0.02345678', '12.12345678']) {
    await field.fill(amount)
    await page.getByRole('button', { name: 'Review' }).click()
    const shown = page.getByText(`${amount}BTC`, { exact: true })

    await expect(shown).toBeVisible()
    for (const width of [260, 280, popupSize.width]) {
      await page.setViewportSize({ width, height: popupSize.height })
      expect(await shown.evaluate(whole), `${amount} BTC at ${width}px`).toBe(true)
    }
    await expect(shown).toHaveCSS('font-size', '40px')

    // A panel a little narrower than the popup sets the amount a little smaller, not by half.
    await page.setViewportSize({ width: popupSize.width - 20, height: popupSize.height })

    const narrowed = await shown.evaluate((drawn) =>
      Number.parseFloat(getComputedStyle(drawn).fontSize),
    )

    expect(narrowed).toBeGreaterThan(36)
    expect(narrowed).toBeLessThan(40)
    await page.setViewportSize({ width: popupSize.width, height: popupSize.height })
    await goBack(page)
  }
})

// A tab's dot hangs after its name, inside the tab, and the name stays in the middle of it.
function dotHangsAfterName(tab: HTMLElement): boolean {
  const box = tab.getBoundingClientRect()
  const name = (tab.firstElementChild as HTMLElement).getBoundingClientRect()
  const dot = (tab.querySelector('[aria-hidden="true"]') as HTMLElement).getBoundingClientRect()
  const middle = (rect: DOMRect) => (rect.left + rect.right) / 2

  return Math.abs(middle(name) - middle(box)) < 1 && dot.left > name.right && dot.right < box.right
}

// The switch under the balance says that a payment waits, whichever tab is open.
test('marks Activity in the tabs while a payment waits to confirm', async ({
  page,
  extensionId,
}) => {
  const parts = { available: '0.01', pending: '0.002', protected: '0.003' }

  await openWalletWith(page, extensionId, parts)

  const marked = page.getByRole('tab', { name: 'Activity has a pending transaction', exact: true })

  await page.getByRole('tab', { name: 'Coins' }).click()
  await expect(marked).toBeVisible()
  expect(await marked.evaluate(dotHangsAfterName)).toBe(true)

  // The page is empty until it loads, so the wait is for the name without its mark.
  mine(1)
  await page.reload()
  await expect(page.getByRole('tab', { name: 'Activity', exact: true })).toBeVisible({
    timeout: 20_000,
  })
  await expect(marked).toHaveCount(0)
})

// The toolbar popup hands making a wallet to this tab: Chrome closes the popup, and a new phrase
// with it, as soon as the user switches apps to save the phrase.
test('the tab opened to make a wallet starts on its new recovery phrase', async ({
  page,
  extensionId,
}) => {
  await page.goto(`chrome-extension://${extensionId}/ledger.html#create`)

  await expect(page.getByRole('heading', { name: 'Recovery phrase' })).toBeVisible()
  await expect(page.getByTestId('mnemonic-word')).toHaveCount(12)

  // Loaded again, it makes no second phrase in place of one that may be saved already.
  await page.reload()
  await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Recovery phrase' })).toHaveCount(0)
})

test('opens dark whatever the system uses, and Settings changes every page', async ({
  page,
  extensionId,
}) => {
  const canvas = (target = page) =>
    target.evaluate(() => getComputedStyle(document.body).backgroundColor)

  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible()
  expect(await canvas()).toBe(darkCanvas)

  await backUpNewMnemonic(page)
  await setPassword(page)
  await openSettings(page)
  await page.getByRole('button', { name: 'Light', exact: true }).click()
  expect(await canvas()).toBe(lightCanvas)

  const sidePanel = await page.context().newPage()

  await sidePanel.goto(`chrome-extension://${extensionId}/sidepanel.html`)
  await expect(sidePanel.getByRole('button', { name: 'Wallet 1' })).toBeVisible()
  expect(await canvas(sidePanel)).toBe(lightCanvas)

  await page.getByRole('button', { name: 'System', exact: true }).click()
  await sidePanel.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(() => canvas(sidePanel)).toBe(darkCanvas)
  expect(await canvas()).toBe(lightCanvas)
})

for (const theme of ['light', 'dark'] as const) {
  test(`captures the popup and design gallery in ${theme} mode`, async ({
    page,
    extensionId,
  }, testInfo) => {
    await page.setViewportSize(popupSize)
    await page.goto(`chrome-extension://${extensionId}/popup.html`)
    await page.evaluate((choice) => localStorage.setItem('theme', choice), theme)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Create a new wallet' })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath(`popup-${theme}.png`) })

    await page.setViewportSize({ width: 800, height: 1200 })
    await page.goto(`chrome-extension://${extensionId}/design.html`)
    await page.screenshot({
      path: testInfo.outputPath(`design-${theme}.png`),
      fullPage: true,
    })
  })
}
