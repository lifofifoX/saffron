import type { BrowserContext, Page } from '@playwright/test'
import { expect } from './fixtures'
import { testDappPage } from './local-services'

export type Outcome = { result?: unknown; error?: { code: number; message: string } }

export async function openDapp(context: BrowserContext): Promise<Page> {
  const dapp = await context.newPage()

  await dapp.goto(testDappPage)
  await expect(dapp.getByTestId('method-getAccounts')).toBeVisible()

  return dapp
}

// Clicks a method's button on the test dApp, with these arguments if given.
export async function startCall(dapp: Page, method: string, values?: unknown[]): Promise<void> {
  const row = dapp.getByTestId(`method-${method}`)

  if (values) await row.getByLabel('Arguments').fill(JSON.stringify(values))
  await row.getByRole('button', { name: method, exact: true }).click()
}

export async function outcomeOf(dapp: Page, method: string): Promise<Outcome> {
  const output = dapp.getByTestId(`result-${method}`)

  await expect(output).not.toBeEmpty({ timeout: 20_000 })

  return JSON.parse((await output.textContent()) ?? '') as Outcome
}

export async function callDapp(dapp: Page, method: string, values?: unknown[]): Promise<Outcome> {
  await startCall(dapp, method, values)

  return outcomeOf(dapp, method)
}

export async function dappEvents(dapp: Page): Promise<{ event: string; values: unknown[] }[]> {
  const text = (await dapp.getByTestId('events').textContent()) ?? ''

  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}
