import type { OrdClient } from '@saffron/chain'
import { maximumInscriptionsPerCoin, outpointOf } from '@saffron/core'
import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { maximumDetailFetches } from '../src/background/services/inscription-details'
import {
  readInscriptionNamer,
  UnnamedInscriptionsError,
} from '../src/background/services/inscription-names'
import { confirmSend, prepareBitcoinSend } from '../src/background/services/send'
import { syncActiveWallet } from '../src/background/services/sync'
import { addPrivateKeyWallet } from '../src/background/services/wallets'
import { InscriptionsTab } from '../src/ui/pages/popup/home/inscriptions-tab'
import { appState } from '../src/ui/stores/app'
import { externalAddress, type FakeChain, fakeInscriptionId } from './fake-chain'
import { screen, show, snapshotInscription, snapshotUtxo, walletState } from './popup-render'
import { ordinalsAddress, paymentAddress, startWallet } from './service-setup'
import { enforceSessionQuota } from './session-quota'

const bombSize = 20_000

let chain: FakeChain

beforeEach(async () => {
  chain = await startWallet()
  enforceSessionQuota()
})

afterEach(async () => {
  await show(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function inscribeMany(outpoint: string, count: number): void {
  for (let index = 0; index < count; index += 1) {
    chain.inscribe(outpoint, fakeInscriptionId(`${outpoint}x${index}`))
  }
}

function detailRequests(): number {
  return chain.askedInscriptions.length
}

// Where the coin carrying the inscriptions lands, and where the payment is paid from.
async function placeBomb(placement: 'ordinals' | 'payment' | 'single-address') {
  if (placement === 'ordinals') {
    return {
      bombAddress: await ordinalsAddress(),
      fundingAddress: await paymentAddress('receive', 0),
    }
  }

  if (placement === 'payment') {
    return {
      bombAddress: await paymentAddress('receive', 0),
      fundingAddress: await paymentAddress('receive', 1),
    }
  }

  await addPrivateKeyWallet({ name: '', privateKey: '01'.padStart(64, '0'), scriptType: 'p2tr' })

  const address = await ordinalsAddress()

  return { bombAddress: address, fundingAddress: address }
}

describe('a coin carrying thousands of inscriptions', () => {
  it.each(['ordinals', 'payment', 'single-address'] as const)(
    'at the %s address leaves syncs and payments working',
    async (placement) => {
      const { bombAddress, fundingAddress } = await placeBomb(placement)
      const bomb = chain.fund(bombAddress, 600n)
      const funding = chain.fund(fundingAddress, 100_000n)

      inscribeMany(bomb, bombSize)

      const { snapshot, utxos } = await syncActiveWallet()
      const bombCoin = snapshot.utxos.find((utxo) => utxo.outpoint === bomb)

      expect(bombCoin).toMatchObject({ inscriptionCount: bombSize })
      expect(utxos.find((utxo) => outpointOf(utxo) === bomb)?.inscriptions).toHaveLength(
        maximumInscriptionsPerCoin,
      )
      expect(snapshot.inscriptions).toHaveLength(maximumInscriptionsPerCoin)
      expect(detailRequests()).toBe(maximumInscriptionsPerCoin)

      const preview = await prepareBitcoinSend({
        recipient: externalAddress,
        amount: '20000',
        feeRate: 1,
        pathIndex: null,
        preimages: [],
        coins: null,
      })

      expect(preview.inputs.map((input) => input.outpoint)).toEqual([funding])
      expect((await confirmSend(preview.planId)).txid).toMatch(/^[0-9a-f]{64}$/)
    },
  )

  it('keeps legitimate inscriptions listed next to coins carrying many', async () => {
    const ordinals = await ordinalsAddress()
    const bombs = chain.dust(ordinals, 300)
    const ordinalsCoin = chain.fund(ordinals, 10_000n)
    const paymentCoin = chain.fund(await paymentAddress('receive', 0), 10_000n)

    for (const bomb of bombs) inscribeMany(bomb, maximumInscriptionsPerCoin + 1)

    chain.inscribe(ordinalsCoin, fakeInscriptionId('ordinals'))
    chain.inscribe(paymentCoin, fakeInscriptionId('payment'))

    const { snapshot, utxos } = await syncActiveWallet()

    expect(snapshot.inscriptions).toHaveLength(bombs.length * maximumInscriptionsPerCoin + 2)
    expect(snapshot.inscriptions.map((inscription) => inscription.id)).toEqual(
      expect.arrayContaining([fakeInscriptionId('ordinals'), fakeInscriptionId('payment')]),
    )
    expect(utxos.filter((utxo) => utxo.inscriptions.length > 0)).toHaveLength(302)
  })

  it('fetches a bounded number of inscription details per sync and keeps them', async () => {
    const coins = chain.dust(await ordinalsAddress(), 300)

    for (const [position, coin] of coins.entries())
      chain.inscribe(coin, fakeInscriptionId(`${position}`))

    const first = (await syncActiveWallet()).snapshot

    expect(detailRequests()).toBe(maximumDetailFetches)
    expect(chain.requests.filter((url) => url.endsWith('/inscriptions'))).toHaveLength(2)
    expect(first.inscriptions.filter((inscription) => inscription.number !== null)).toHaveLength(
      maximumDetailFetches,
    )

    const second = (await syncActiveWallet()).snapshot

    expect(detailRequests()).toBe(coins.length)
    expect(second.inscriptions.every((inscription) => inscription.number !== null)).toBe(true)

    await syncActiveWallet()

    expect(detailRequests()).toBe(coins.length)
  })

  // ord is asked about only so many at once. One past that would show with no number, and a site
  // decides the order, so a review with more to name than that has no namer at all.
  it('names every inscription a review lists by its number, or refuses to name any', async () => {
    const ids = Array.from({ length: maximumDetailFetches + 1 }, (_, position) =>
      fakeInscriptionId(`incoming-${position}`),
    )
    const ord = {
      inscriptions: async (asked: string[]) =>
        asked.map((id, number) => ({ id, number, contentType: null })),
      contentUrl: (id: string) => `http://ord/content/${id}`,
    } as unknown as OrdClient
    const [first = '', second = ''] = ids

    await expect(readInscriptionNamer(ids, null, ord)).rejects.toThrow(UnnamedInscriptionsError)
    expect((await readInscriptionNamer(ids.slice(1), null, ord))(second)).toEqual({
      id: second,
      number: 0,
      contentType: null,
      contentUrl: `http://ord/content/${second}`,
    })
    expect((await readInscriptionNamer([first, first], null, ord))(first).number).toBe(0)
  })

  it('shows an inscription without details by its ID, and counts the ones not listed', async () => {
    const id = `${'e'.repeat(64)}i0`
    const outpoint = `${'e'.repeat(64)}:0`

    appState.value = walletState({
      utxos: [
        snapshotUtxo({
          outpoint,
          value: '600',
          address: 'bcrt1pordinals',
          role: 'ordinals',
          inscriptionCount: bombSize,
          protectionReasons: ['ordinals-address'],
        }),
      ],
      inscriptions: [
        snapshotInscription({ id, number: null, contentType: null, outpoint, postage: '600' }),
      ],
    })
    await show(h(InscriptionsTab, {}))

    expect(screen().textContent).toContain('eeeeeeee…')
    expect(screen().textContent).toContain('19,999 more inscriptions not shown')
  })
})
