import { dustLimitFor, networks } from '@saffron/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setOutpointLocked } from '../src/background/services/coin-control'
import {
  noPicksMessage,
  pickedCoinGoneMessage,
  pickedInscriptionAtRiskMessage,
} from '../src/background/services/coin-picks'
import { confirmSend, prepareBitcoinSend } from '../src/background/services/send'
import { walletAddresses } from '../src/background/services/wallet-addresses'
import { requireActiveWallet } from '../src/background/services/wallets'
import type { CoinPicks } from '../src/shared/wallet-types'
import { externalAddress, type FakeChain, fakeInscriptionId } from './fake-chain'
import { changeAddressOf, paymentAddress, startWallet } from './service-setup'

let chain: FakeChain
let ordinals: string

beforeEach(async () => {
  chain = await startWallet()
  ordinals = (await walletAddresses(await requireActiveWallet(), networks.regtest)).ordinals(
    0,
  ).address
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function sendPicked(amount: string, coins: CoinPicks) {
  return prepareBitcoinSend({
    recipient: externalAddress,
    amount,
    feeRate: 1,
    pathIndex: null,
    preimages: [],
    coins,
  })
}

function inputsOf(preview: { inputs: { outpoint: string }[] }): string[] {
  return preview.inputs.map((input) => input.outpoint)
}

describe('picking coins by hand', () => {
  it('spends exactly the picked coins, with change', async () => {
    const small = chain.fund(await paymentAddress('receive', 0), 20_000n)
    const large = chain.fund(await paymentAddress('receive', 1), 500_000n)
    const preview = await sendPicked('10000', {
      outpoints: [small],
      confirmed: [],
      confirmedPending: [],
    })

    expect(inputsOf(preview)).toEqual([small])
    expect(inputsOf(preview)).not.toContain(large)
    expect(preview.picked).toBe(true)
    expect(changeAddressOf(preview)).toBe(await paymentAddress('change', 0))
  })

  it('spends every picked coin, even when fewer would cover the amount', async () => {
    const first = chain.fund(await paymentAddress('receive', 0), 100_000n)
    const second = chain.fund(await paymentAddress('receive', 1), 100_000n)
    const preview = await sendPicked('10000', {
      outpoints: [first, second],
      confirmed: [],
      confirmedPending: [],
    })

    expect(inputsOf(preview).sort()).toEqual([first, second].sort())
  })

  it('sends everything picked with Max', async () => {
    const picked = chain.fund(await paymentAddress('receive', 0), 50_000n)

    chain.fund(await paymentAddress('receive', 1), 500_000n)

    const preview = await sendPicked('max', {
      outpoints: [picked],
      confirmed: [],
      confirmedPending: [],
    })

    expect(inputsOf(preview)).toEqual([picked])
    expect(preview.outputs).toHaveLength(1)
    expect(BigInt(preview.amount) + BigInt(preview.fee)).toBe(50_000n)
  })

  it('refuses when the picked coins fall short, instead of adding others', async () => {
    const picked = chain.fund(await paymentAddress('receive', 0), 20_000n)

    chain.fund(await paymentAddress('receive', 1), 500_000n)

    await expect(
      sendPicked('30000', { outpoints: [picked], confirmed: [], confirmedPending: [] }),
    ).rejects.toThrow(/Insufficient funds/)
  })

  it('refuses no picks', async () => {
    chain.fund(await paymentAddress('receive', 0), 20_000n)

    await expect(
      sendPicked('10000', { outpoints: [], confirmed: [], confirmedPending: [] }),
    ).rejects.toThrow(noPicksMessage)
  })

  it('spends a protected coin only once the user confirmed it', async () => {
    const plain = chain.fund(ordinals, 50_000n)

    await expect(
      sendPicked('10000', { outpoints: [plain], confirmed: [], confirmedPending: [] }),
    ).rejects.toThrow('is protected now. Pick it again to confirm spending it.')

    const preview = await sendPicked('10000', {
      outpoints: [plain],
      confirmed: [plain],
      confirmedPending: [],
    })

    expect(inputsOf(preview)).toEqual([plain])
    expect((await confirmSend(preview.planId)).txid).toMatch(/^[0-9a-f]{64}$/)
  })

  it('spends a coin the user locked once they confirm it', async () => {
    const locked = chain.fund(await paymentAddress('receive', 0), 50_000n)

    await setOutpointLocked(locked, true)

    await expect(
      sendPicked('10000', { outpoints: [locked], confirmed: [], confirmedPending: [] }),
    ).rejects.toThrow('is protected now')

    const preview = await sendPicked('10000', {
      outpoints: [locked],
      confirmed: [locked],
      confirmedPending: [],
    })

    expect(inputsOf(preview)).toEqual([locked])
    expect((await confirmSend(preview.planId)).txid).toMatch(/^[0-9a-f]{64}$/)
  })

  it('spends a dust coin picked by hand alongside another coin, even when below its input fee', async () => {
    const dust = chain.fund(await paymentAddress('receive', 0), dustLimitFor('p2wpkh') - 1n)
    const funding = chain.fund(await paymentAddress('receive', 1), 50_000n)
    const preview = await prepareBitcoinSend({
      recipient: externalAddress,
      amount: '10000',
      feeRate: 10,
      pathIndex: null,
      preimages: [],
      coins: { outpoints: [dust, funding], confirmed: [], confirmedPending: [] },
    })

    expect(inputsOf(preview).sort()).toEqual([dust, funding].sort())
    expect((await confirmSend(preview.planId)).txid).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses a dust coin picked alone when it cannot fund an output above dust', async () => {
    const dust = chain.fund(await paymentAddress('receive', 0), dustLimitFor('p2wpkh') - 1n)

    await expect(
      sendPicked('max', { outpoints: [dust], confirmed: [], confirmedPending: [] }),
    ).rejects.toThrow(/Insufficient funds/)
  })

  it('still asks for confirmation before spending a protected dust coin', async () => {
    const dust = chain.fund(ordinals, dustLimitFor('p2tr') - 1n)
    const funding = chain.fund(await paymentAddress('receive', 0), 50_000n)

    await expect(
      sendPicked('10000', { outpoints: [dust, funding], confirmed: [], confirmedPending: [] }),
    ).rejects.toThrow('is protected now. Pick it again to confirm spending it.')

    const preview = await sendPicked('10000', {
      outpoints: [dust, funding],
      confirmed: [dust],
      confirmedPending: [],
    })

    expect(inputsOf(preview).sort()).toEqual([dust, funding].sort())
  })

  it('spends a pending coin only once the user confirmed it, and marks it for Review', async () => {
    const unconfirmed = chain.fund(await paymentAddress('receive', 0), 50_000n, {
      confirmed: false,
    })

    await expect(
      sendPicked('10000', { outpoints: [unconfirmed], confirmed: [], confirmedPending: [] }),
    ).rejects.toThrow(
      "isn't confirmed and indexed by ord now. Pick it again to confirm spending it.",
    )

    const preview = await sendPicked('10000', {
      outpoints: [unconfirmed],
      confirmed: [],
      confirmedPending: [unconfirmed],
    })

    expect(preview.inputs).toMatchObject([{ outpoint: unconfirmed, pendingLeaves: true }])
    expect((await confirmSend(preview.planId)).txid).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses a coin confirmed as pending that is protected too', async () => {
    const arriving = chain.fund(ordinals, 50_000n, { confirmed: false })

    await expect(
      sendPicked('10000', { outpoints: [arriving], confirmed: [], confirmedPending: [arriving] }),
    ).rejects.toThrow('is protected now. Pick it again to confirm spending it.')

    const preview = await sendPicked('10000', {
      outpoints: [arriving],
      confirmed: [arriving],
      confirmedPending: [arriving],
    })

    expect(inputsOf(preview)).toEqual([arriving])
  })

  it('puts a pending coin before the confirmed ones, whose tail pays the fee', async () => {
    const plain = chain.fund(await paymentAddress('receive', 0), 50_000n)
    const unconfirmed = chain.fund(await paymentAddress('receive', 1), 20_000n, {
      confirmed: false,
    })
    const inscribed = chain.fund(ordinals, 10_000n)

    chain.inscribe(inscribed, fakeInscriptionId('first'))

    const preview = await sendPicked('30000', {
      outpoints: [plain, unconfirmed, inscribed],
      confirmed: [inscribed],
      confirmedPending: [unconfirmed],
    })

    expect(inputsOf(preview)).toEqual([inscribed, unconfirmed, plain])
    expect(preview.inputs.map((input) => input.pendingLeaves)).toEqual([false, true, false])
  })

  it('leaves a pending coin unmarked when its SATS all reach change', async () => {
    const plain = chain.fund(await paymentAddress('receive', 0), 50_000n)
    const unconfirmed = chain.fund(await paymentAddress('receive', 1), 20_000n, {
      confirmed: false,
    })
    const inscribed = chain.fund(ordinals, 10_000n)

    chain.inscribe(inscribed, fakeInscriptionId('first'))

    const preview = await sendPicked('10000', {
      outpoints: [plain, unconfirmed, inscribed],
      confirmed: [inscribed],
      confirmedPending: [unconfirmed],
    })

    expect(inputsOf(preview)).toEqual([inscribed, unconfirmed, plain])
    expect(preview.outputs.map((output) => output.kind)).toEqual(['recipient', 'change'])
    expect(preview.inputs.map((input) => input.pendingLeaves)).toEqual([false, false, false])
  })

  it('marks a pending coin paid to the wallet itself only when the fee takes its SATS', async () => {
    const plain = chain.fund(await paymentAddress('receive', 0), 50_000n)
    const unconfirmed = chain.fund(await paymentAddress('receive', 1), 20_000n, {
      confirmed: false,
    })
    const toSelf = async (amount: string, outpoints: string[]) =>
      prepareBitcoinSend({
        recipient: await paymentAddress('receive', 2),
        amount,
        feeRate: 1,
        pathIndex: null,
        preimages: [],
        coins: { outpoints, confirmed: [], confirmedPending: [unconfirmed] },
      })

    const beside = await toSelf('20000', [unconfirmed, plain])

    expect(beside.inputs.map((input) => input.pendingLeaves)).toEqual([false, false])

    const alone = await toSelf('max', [unconfirmed])

    expect(alone.inputs.map((input) => input.pendingLeaves)).toEqual([true])
  })

  it('refuses a coin a broadcast already spent', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 50_000n)

    chain.fund(await paymentAddress('receive', 1), 50_000n)
    await confirmSend(
      (await sendPicked('10000', { outpoints: [coin], confirmed: [], confirmedPending: [] }))
        .planId,
    )

    await expect(
      sendPicked('10000', { outpoints: [coin], confirmed: [], confirmedPending: [] }),
    ).rejects.toThrow(pickedCoinGoneMessage)
  })

  it('puts a coin carrying inscriptions first, so its SATS reach the recipient', async () => {
    const plain = chain.fund(await paymentAddress('receive', 0), 50_000n)
    const inscribed = chain.fund(ordinals, 10_000n)

    chain.inscribe(inscribed, fakeInscriptionId('picked'))

    const preview = await sendPicked('20000', {
      outpoints: [plain, inscribed],
      confirmed: [inscribed],
      confirmedPending: [],
    })

    expect(inputsOf(preview)).toEqual([inscribed, plain])
    expect(preview.warnings).toEqual([])
  })

  it('refuses to split an inscription on a protected coin, in plain words', async () => {
    const inscribed = chain.fund(ordinals, 50_000n)

    chain.inscribe(inscribed, fakeInscriptionId('picked'))

    await expect(
      sendPicked('10000', { outpoints: [inscribed], confirmed: [inscribed], confirmedPending: [] }),
    ).rejects.toThrow(pickedInscriptionAtRiskMessage)
  })

  it('counts a payment coin the user locked as protected when its inscription would split', async () => {
    const inscribed = chain.fund(await paymentAddress('receive', 0), 50_000n)

    chain.inscribe(inscribed, fakeInscriptionId('picked'))

    expect(
      (await sendPicked('10000', { outpoints: [inscribed], confirmed: [], confirmedPending: [] }))
        .warnings,
    ).toHaveLength(1)

    await setOutpointLocked(inscribed, true)

    await expect(
      sendPicked('10000', { outpoints: [inscribed], confirmed: [inscribed], confirmedPending: [] }),
    ).rejects.toThrow(pickedInscriptionAtRiskMessage)
  })
})
