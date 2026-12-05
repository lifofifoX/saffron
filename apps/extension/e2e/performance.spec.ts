import type { Page } from '@playwright/test'
import { appScriptsLeftToFetch, startingScriptBytes, startingStyleBytes } from './built-scripts'
import { stopServiceWorker } from './devtools'
import { expect, test } from './fixtures'
import { backUpNewMnemonic, popupMemory, popupSize, setPassword } from './flows'

// CI's shared runners draw about twice as slowly, so there the time budgets catch only a paint
// that got much slower.
const runnerSlowdown = process.env.CI ? 3 : 1
const firstRenderBudgetMilliseconds = 100 * runnerSlowdown
const balanceBudgetMilliseconds = 200 * runnerSlowdown
const startingScriptBudgetBytes = 10_000
const sandboxStyleBudgetBytes = 4_000
const attempts = 5
const draftRecipient = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'

type Timing = { firstRender: number; balance: number }

// A page that keeps what it had drawn as it marked its first render.
type MarkingWindow = Window & { drawnAtFirstRender?: string }

function median(values: number[]): number {
  return (
    values.toSorted((first, second) => first - second)[Math.floor(values.length / 2)] ?? Infinity
  )
}

// When the page that just loaded first drew the popup, and first drew its balance.
async function loadTiming(page: Page): Promise<Timing> {
  await page.waitForFunction(() =>
    ['saffron:first-render', 'saffron:balance-rendered'].every(
      (name) => performance.getEntriesByName(name).length > 0,
    ),
  )

  return page.evaluate(() => {
    const startOf = (name: string) => {
      const [mark] = performance.getEntriesByName(name)

      if (!mark) throw new Error(`The page made no ${name} mark`)

      return mark.startTime
    }

    return {
      firstRender: startOf('saffron:first-render'),
      balance: startOf('saffron:balance-rendered'),
    }
  })
}

// Has every page that loads from now on keep the text it shows as it marks its first render.
async function keepDrawnAtFirstRender(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const mark = performance.mark.bind(performance)

    performance.mark = (name, options) => {
      if (name === 'saffron:first-render') {
        ;(window as MarkingWindow).drawnAtFirstRender =
          document.querySelector('#app')?.textContent ?? ''
      }

      return mark(name, options)
    }
  })
}

// When the page that just loaded marked its first render, and the text it showed then.
async function firstRender(page: Page): Promise<{ at: number; drawn: string }> {
  await page.waitForFunction(() => performance.getEntriesByName('saffron:first-render').length > 0)

  return page.evaluate(() => ({
    at: performance.getEntriesByName('saffron:first-render')[0]?.startTime ?? Infinity,
    drawn: (window as MarkingWindow).drawnAtFirstRender ?? '',
  }))
}

// A new wallet's Home, synced once, so a reload draws it from the snapshot.
async function openNewWallet(page: Page, extensionId: string): Promise<void> {
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await expect(page.getByTestId('total-balance')).toHaveText(/BTC/, { timeout: 20_000 })
}

test('the popup paints the cached snapshot within budget', async ({ page, extensionId }) => {
  await openNewWallet(page, extensionId)

  const timings: Timing[] = []

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await page.reload()
    timings.push(await loadTiming(page))
  }

  test.info().annotations.push({ type: 'timings', description: JSON.stringify(timings) })
  expect(median(timings.map((timing) => timing.firstRender))).toBeLessThan(
    firstRenderBudgetMilliseconds,
  )
  expect(median(timings.map((timing) => timing.balance))).toBeLessThan(balanceBudgetMilliseconds)
})

// A popup that opens again on a draft shows nothing until that screen's code has loaded, so its
// first render is the one that draws the screen, which loading it must leave within the budget.
test('the popup paints a Send draft it opens again on within budget', async ({
  page,
  extensionId,
}) => {
  await keepDrawnAtFirstRender(page)
  await openNewWallet(page, extensionId)
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByLabel('Recipient').fill(draftRecipient)
  await expect.poll(() => popupMemory(page)).toContain(draftRecipient)

  const renders: number[] = []

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await page.reload()

    const { at, drawn } = await firstRender(page)

    expect(drawn).toContain('Send bitcoin')
    renders.push(at)
  }

  await expect(page.getByLabel('Recipient address')).toHaveValue(draftRecipient)
  test.info().annotations.push({ type: 'timings', description: JSON.stringify(renders) })
  expect(median(renders)).toBeLessThan(firstRenderBudgetMilliseconds)
})

// A page's first script asks for the app state before the app's scripts load, so a stopped service
// worker starts while they do.
test('the popup paints within budget when Chrome has stopped the service worker', async ({
  context,
  page,
  extensionId,
  userDataDirectory,
}) => {
  await openNewWallet(page, extensionId)

  const timings: Timing[] = []

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await stopServiceWorker(context, page, { userDataDirectory, extensionId })
    await page.reload()
    timings.push(await loadTiming(page))
  }

  test.info().annotations.push({ type: 'timings', description: JSON.stringify(timings) })
  expect(median(timings.map((timing) => timing.firstRender))).toBeLessThan(
    firstRenderBudgetMilliseconds,
  )
})

// The sandbox page loads once for each inscription drawn, and a wallet page's first script runs
// before anything is drawn, so neither may pull in the wallet's code.
test('the scripts the sandbox page and a wallet page start with stay small', () => {
  for (const pageFile of [
    'inscription.html',
    'popup.html',
    'sidepanel.html',
    'ledger.html',
    'approve.html',
  ]) {
    expect(startingScriptBytes(pageFile), pageFile).toBeLessThan(startingScriptBudgetBytes)
  }

  expect(startingStyleBytes('inscription.html'), 'inscription.html css').toBeLessThan(
    sandboxStyleBudgetBytes,
  )
})

// A wallet page's first script imports its app once it has asked for the app state, so the page
// names the app's scripts for Chrome to fetch meanwhile.
test("a wallet page names its app's scripts, so they load beside its first script", () => {
  for (const pageFile of ['popup.html', 'sidepanel.html', 'ledger.html', 'approve.html']) {
    expect(appScriptsLeftToFetch(pageFile), pageFile).toEqual([])
  }
})
