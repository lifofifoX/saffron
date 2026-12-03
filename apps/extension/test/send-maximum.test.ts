import { networks } from '@saffron/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { pickedInscriptionAtRiskMessage } from '../src/background/services/coin-picks'
import { maximumBitcoin, prepareBitcoinSend } from '../src/background/services/send'
import { walletAddresses } from '../src/background/services/wallet-addresses'
import { requireActiveWallet } from '../src/background/services/wallets'
import type { CoinPicks } from '../src/shared/wallet-types'
import { externalAddress, type FakeChain, fakeInscriptionId } from './fake-chain'
import { paymentAddress, startWallet } from './service-setup'

let chain: FakeChain

beforeEach(async () => {
  chain = await startWallet()
})

function asked(feeRate: number, coins: CoinPicks | null = null) {
  return { recipient: externalAddress, feeRate, pathIndex: null, coins }
}

async function reviewed(feeRate: number, coins: CoinPicks | null = null): Promise<string> {
  const preview = await prepareBitcoinSend({
    ...asked(feeRate, coins),
    amount: 'max',
    preimages: [],
  })

  return preview.amount
}

describe('the amount Max would send', () => {
  it('is what Review then sends of the coins Send spends on its own, less at a higher rate', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)
    chain.fund(await paymentAddress('receive', 1), 30_000n)

    const slow = await maximumBitcoin(asked(1))
    const fast = await maximumBitcoin(asked(20))

    expect(slow.amount).toBe(await reviewed(1))
    expect(fast.amount).toBe(await reviewed(20))
    expect(BigInt(fast.amount ?? 0)).toBeLessThan(BigInt(slow.amount ?? 0))
    expect(BigInt(slow.amount ?? 0)).toBeLessThan(80_000n)
  })

  it('leaves out a coin worth less than its fee at the rate', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)
    chain.fund(await paymentAddress('receive', 1), 1_000n)

    const { amount } = await maximumBitcoin(asked(20))

    expect(BigInt(amount ?? 0)).toBeLessThan(50_000n)
    expect(amount).toBe(await reviewed(20))
  })

  it('is what Review then sends of the picked coins alone', async () => {
    const picked = chain.fund(await paymentAddress('receive', 0), 50_000n)

    chain.fund(await paymentAddress('receive', 1), 30_000n)

    const picks = { outpoints: [picked], confirmed: [], confirmedPending: [] }
    const { amount } = await maximumBitcoin(asked(2, picks))

    expect(BigInt(amount ?? 0)).toBeLessThan(50_000n)
    expect(amount).toBe(await reviewed(2, picks))
  })

  it('is unknown while the recipient is no address', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)

    expect(await maximumBitcoin({ ...asked(1), recipient: 'bcrt1qhalf' })).toEqual({
      amount: null,
    })
  })

  it('says when the coins do not cover the fee', async () => {
    chain.fund(await paymentAddress('receive', 0), 700n)

    await expect(maximumBitcoin(asked(5))).rejects.toThrow('Insufficient funds')
  })

  it('refuses a pick as Review would', async () => {
    const record = await requireActiveWallet()
    const ordinals = (await walletAddresses(record, networks.regtest)).ordinals(0)
    const kept = chain.fund(ordinals.address, 50_000n)
    const picks = { outpoints: [kept], confirmed: [], confirmedPending: [] }

    await expect(maximumBitcoin(asked(1, picks))).rejects.toThrow(
      'is protected now. Pick it again to confirm spending it.',
    )
  })

  it('refuses picks whose fee would take an inscription on a protected coin, as Review would', async () => {
    const record = await requireActiveWallet()
    const ordinals = (await walletAddresses(record, networks.regtest)).ordinals(0)
    const inscribed = chain.fund(ordinals.address, 10_000n)

    chain.inscribe(inscribed, fakeInscriptionId('kept'))

    const picks = { outpoints: [inscribed], confirmed: [inscribed], confirmedPending: [] }

    await expect(maximumBitcoin(asked(1, picks))).rejects.toThrow(pickedInscriptionAtRiskMessage)
    await expect(
      prepareBitcoinSend({ ...asked(1, picks), amount: 'max', preimages: [] }),
    ).rejects.toThrow(pickedInscriptionAtRiskMessage)
  })
})
