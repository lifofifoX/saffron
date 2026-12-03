import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appState } from '../src/background/services/app-state'
import { longLabelMessage, setOutpointLabel } from '../src/background/services/coin-control'
import { maximumCoinLabelLength } from '../src/shared/coin-labels'
import type { FakeChain } from './fake-chain'
import { activeAccountState, paymentAddress, startWallet } from './service-setup'

let chain: FakeChain

beforeEach(async () => {
  chain = await startWallet()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('coin labels', () => {
  it('keeps a trimmed label for the coin, and hands it to the popup', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 10_000n)

    await setOutpointLabel(coin, '  From the exchange ')

    expect((await activeAccountState()).coinLabels).toEqual({ [coin]: 'From the exchange' })
    expect((await appState()).coinLabels).toEqual({ [coin]: 'From the exchange' })
  })

  it('replaces a label, and removes it when emptied', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 10_000n)
    const other = chain.fund(await paymentAddress('receive', 1), 10_000n)

    await setOutpointLabel(coin, 'First')
    await setOutpointLabel(other, 'Other')
    await setOutpointLabel(coin, 'Second')

    expect((await activeAccountState()).coinLabels).toEqual({ [coin]: 'Second', [other]: 'Other' })

    await setOutpointLabel(coin, '   ')

    expect((await activeAccountState()).coinLabels).toEqual({ [other]: 'Other' })
  })

  it('refuses a label that is too long, or a coin that is not an outpoint', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 10_000n)

    await expect(setOutpointLabel(coin, 'x'.repeat(maximumCoinLabelLength + 1))).rejects.toThrow(
      longLabelMessage,
    )
    await expect(setOutpointLabel('not an outpoint', 'Note')).rejects.toThrow('Invalid outpoint')
    expect((await activeAccountState()).coinLabels).toEqual({})
  })

  it('reads no chain to save a label', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 10_000n)
    const before = chain.requests.length

    await setOutpointLabel(coin, 'Note')

    expect(chain.requests.length).toBe(before)
  })
})
