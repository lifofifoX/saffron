import type { BrowserContext, Page } from '@playwright/test'
import type { ProviderInscription } from '@saffron/provider'
import { callDapp, openDapp, outcomeOf, startCall } from './dapp-flows'
import { expect, launchProfile, test } from './fixtures'
import { approveIn, showInscription } from './flows'
import { approvalFor, startSaffron } from './portal-flows'
import { fund, inscribeText, inscriptionAddress, mine } from './regtest'

type Trader = { popup: Page; dapp: Page; ordinals: string; payment: string }

async function startTrader(context: BrowserContext, extensionId: string): Promise<Trader> {
  const popup = await startSaffron(context, extensionId)
  const dapp = await openDapp(context)
  const connect = await approvalFor(dapp, () => startCall(dapp, 'requestAccounts'))

  await Promise.all([connect.waitForEvent('close'), approveIn(connect, 'Connect')])
  await outcomeOf(dapp, 'requestAccounts')

  const { result } = await callDapp(dapp, 'getAddresses')
  const addresses = result as { address: string; purpose: string }[]
  const addressOf = (purpose: string) =>
    addresses.find((entry) => entry.purpose === purpose)?.address ?? ''

  return { popup, dapp, ordinals: addressOf('ordinals'), payment: addressOf('payment') }
}

// Listings and offers return signatures. Purchases, accepted offers and bump preparation also push.
async function signFlow(
  trader: Trader,
  flow: 'list' | 'offer' | 'prepareBumps' | 'buy' | 'accept',
  values: unknown[],
  check: (approval: Page) => Promise<void>,
): Promise<Record<string, string>> {
  const approval = await approvalFor(trader.dapp, () => startCall(trader.dapp, flow, values))

  await check(approval)
  const sign = () => Promise.all([approval.waitForEvent('close'), approveIn(approval, 'Sign')])
  if (flow === 'list' || flow === 'offer') {
    await sign()
  } else {
    const broadcast = await approvalFor(trader.dapp, sign)
    await Promise.all([broadcast.waitForEvent('close'), approveIn(broadcast, 'Broadcast')])
  }

  const outcome = await outcomeOf(trader.dapp, flow)

  expect(outcome.error).toBeUndefined()

  return outcome.result as Record<string, string>
}

// Mining doesn't refresh what sites read until Saffron syncs again, as the popup does on opening.
async function syncAfterMining(trader: Trader, ready: (coins: number[]) => boolean) {
  await trader.popup.reload()
  await expect
    .poll(
      async () => {
        const { result } = await callDapp(trader.dapp, 'getBitcoinUtxos', [0, 100])

        return ready((result as { satoshis: number }[]).map(({ satoshis }) => satoshis))
      },
      { timeout: 45_000, intervals: [2_000] },
    )
    .toBe(true)
}

async function inscriptionOf(trader: Trader, inscriptionId: string): Promise<ProviderInscription> {
  await trader.popup.reload()
  await showInscription(trader.popup, inscriptionId, 30_000)
  await expect
    .poll(
      async () => {
        const { result } = await callDapp(trader.dapp, 'getInscriptions', [0, 100])

        return (result as { list: ProviderInscription[] }).list.map((entry) => entry.inscriptionId)
      },
      { timeout: 45_000, intervals: [2_000] },
    )
    .toContain(inscriptionId)

  const { result } = await callDapp(trader.dapp, 'getInscriptions', [0, 100])
  const found = (result as { list: ProviderInscription[] }).list.find(
    (entry) => entry.inscriptionId === inscriptionId,
  )

  if (!found) throw new Error(`No ${inscriptionId}`)

  return found
}

test('a site lists, buys and makes offers through window.saffron on regtest', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(300_000)

  const seller = await startTrader(context, extensionId)
  const listed = inscribeText('Listed on a site', seller.ordinals)
  const offered = inscribeText('Offered on a site', seller.ordinals)

  await inscriptionOf(seller, listed)

  const { psbt: listing } = await signFlow(seller, 'list', [listed, 50_000], async (approval) => {
    await expect(approval.getByRole('heading', { name: 'Sign PSBT' })).toBeVisible()
    await expect(approval.getByTestId('approval-listing')).toContainText(listed)
    await expect(approval.getByTestId('approval-listing-payment')).toContainText(
      'Your payment address',
    )
    await expect(approval.getByTestId('approval-listing-payment')).toContainText('0.0005')
  })

  const buyerProfile = await launchProfile()

  try {
    const buyer = await startTrader(buyerProfile.context, buyerProfile.extensionId)

    fund(buyer.payment, '0.01')
    await syncAfterMining(buyer, (coins) => coins.includes(1_000_000))
    await signFlow(buyer, 'prepareBumps', [1_000], async (approval) => {
      await expect(approval.getByTestId('approval-outputs').getByRole('listitem')).toHaveCount(3)
      await expect(approval.getByTestId('approval-leaving')).toContainText('0.00001')
    })
    mine()
    await syncAfterMining(buyer, (coins) => coins.filter((value) => value === 600).length === 2)

    const { txid: bought } = await signFlow(buyer, 'buy', [listing, 1_000], async (approval) => {
      const outputs = approval.getByTestId('approval-outputs').getByRole('listitem')

      await expect(approval.getByTestId('approval-signing')).toContainText('3 of 4 inputs')
      await expect(outputs.nth(1)).toContainText('Your protected address')
      await expect(outputs.nth(1).getByTestId('approval-output-inscriptions')).toContainText(listed)
      await expect(outputs.nth(2)).toContainText('Someone else')
      await expect(outputs.nth(2)).toContainText('0.0005')
    })

    expect(bought).toMatch(/^[0-9a-f]{64}$/)
    mine()
    expect(await inscriptionAddress(listed)).toBe(buyer.ordinals)

    const coin = await inscriptionOf(seller, offered)

    await syncAfterMining(buyer, (coins) => coins.length > 0 && !coins.includes(600))

    const { psbt: offer } = await signFlow(
      buyer,
      'offer',
      [
        { output: coin.output, value: coin.outputValue, address: coin.address },
        40_000,
        seller.payment,
        1_000,
      ],
      async (approval) => {
        await expect(approval.getByTestId('approval-signing')).toContainText('1 of 2 inputs')
        await expect(
          approval.getByTestId('approval-outputs').getByRole('listitem').nth(0),
        ).toContainText('Your protected address')
      },
    )

    await signFlow(seller, 'accept', [offer], async (approval) => {
      const outputs = approval.getByTestId('approval-outputs').getByRole('listitem')

      await expect(outputs.nth(0)).toContainText('Someone else')
      await expect(outputs.nth(0).getByTestId('approval-output-inscriptions')).toContainText(
        offered,
      )
      await expect(outputs.nth(1)).toContainText('Your payment address')
      await expect(approval.getByText('This wallet gets')).toBeVisible()
    })
    mine()
    expect(await inscriptionAddress(offered)).toBe(buyer.ordinals)
  } finally {
    await buyerProfile.close()
  }
})
