import { beforeEach, describe, expect, it } from 'vitest'
import {
  confirmSend,
  prepareBitcoinSend,
  prepareInscriptionSend,
  readAheadSend,
} from '../src/background/services/send'
import { lock, unlock } from '../src/background/services/session'
import { syncActiveWallet } from '../src/background/services/sync'
import { readStorage } from '../src/background/storage/extension-storage'
import { sessionKeys } from '../src/shared/storage-keys'
import { externalAddress, type FakeChain, fakeInscriptionId } from './fake-chain'
import { ordinalsAddress, paymentAddress, startWallet, vaultPassword } from './service-setup'

let chain: FakeChain

beforeEach(async () => {
  chain = await startWallet()
})

const form = {
  recipient: externalAddress,
  amount: '20000',
  feeRate: 1,
  pathIndex: null,
  coins: null,
}

function review() {
  return prepareBitcoinSend({ ...form, preimages: [] })
}

function txidOf(outpoint: string): string {
  return outpoint.split(':')[0] ?? ''
}

function hexReads(txid: string): number {
  return chain.requests.filter((url) => url.endsWith(`/tx/${txid}/hex`)).length
}

describe('a send read ahead of its review', () => {
  it('reads the funding transaction Review then takes without asking again', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 100_000n)

    await readAheadSend({ kind: 'bitcoin', ...form })

    expect(hexReads(txidOf(coin))).toBe(1)

    const preview = await review()

    expect(preview.inputs.map((input) => input.outpoint)).toEqual([coin])
    expect(hexReads(txidOf(coin))).toBe(1)
  })

  it('keeps no plan', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    await readAheadSend({ kind: 'bitcoin', ...form })

    expect(await readStorage('session', sessionKeys.pendingPlan)).toBeNull()
  })

  it('fails as Review of the form would', async () => {
    chain.fund(await paymentAddress('receive', 0), 10_000n)

    await expect(readAheadSend({ kind: 'bitcoin', ...form })).rejects.toThrow('Insufficient funds')
  })

  it('builds nothing for a wallet without a coin whose funding transaction a plan reads', async () => {
    chain.fund(await ordinalsAddress(0), 10_000n)

    await expect(readAheadSend({ kind: 'bitcoin', ...form })).resolves.toBeUndefined()
  })

  it('shares a read under way with Review', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 100_000n)

    await syncActiveWallet()

    const reading = chain.hold(`/tx/${txidOf(coin)}/hex`)
    const ahead = readAheadSend({ kind: 'bitcoin', ...form })

    await reading.held

    const reviewing = review()

    // Long enough for Review to reach the read, which it would ask for again if it shared none.
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(hexReads(txidOf(coin))).toBe(1)

    reading.release()
    await ahead

    expect((await reviewing).inputs.map((input) => input.outpoint)).toEqual([coin])
    expect(hexReads(txidOf(coin))).toBe(1)
  })

  it('reads the fee coin of an inscription send', async () => {
    const inscriptionId = fakeInscriptionId('ahead')
    const inscribed = chain.fund(await ordinalsAddress(0), 10_000n)
    const feeCoin = chain.fund(await paymentAddress('receive', 0), 100_000n)
    const send = { inscriptionId, recipient: externalAddress, feeRate: 1, pathIndex: null }

    chain.inscribe(inscribed, inscriptionId)

    await readAheadSend({ kind: 'inscription', ...send })

    expect(hexReads(txidOf(feeCoin))).toBe(1)

    await prepareInscriptionSend({ ...send, preimages: [] })

    expect(hexReads(txidOf(feeCoin))).toBe(1)
  })

  it('reads the funding transaction of an unconfirmed coin each time', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    const first = await review()
    const { txid } = await confirmSend(first.planId)
    const change = `${txid}:${first.outputs.findIndex((output) => output.kind === 'change')}`
    const picked = {
      ...form,
      coins: { outpoints: [change], confirmed: [], confirmedPending: [change] },
    }

    chain.applyBroadcast(txid)

    await readAheadSend({ kind: 'bitcoin', ...picked })

    expect(hexReads(txid)).toBe(1)

    const second = await prepareBitcoinSend({ ...picked, preimages: [] })

    expect(second.inputs.map((input) => input.outpoint)).toEqual([change])
    expect(hexReads(txid)).toBe(2)
  })

  it('keeps no funding transaction past a lock', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 100_000n)

    await readAheadSend({ kind: 'bitcoin', ...form })
    await lock()
    await unlock(vaultPassword)
    await review()

    expect(hexReads(txidOf(coin))).toBe(2)
  })

  it('keeps no funding transaction whose read began before a lock and ended after it', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 100_000n)

    await syncActiveWallet()

    const reading = chain.hold(`/tx/${txidOf(coin)}/hex`)
    const ahead = readAheadSend({ kind: 'bitcoin', ...form }).catch(() => undefined)

    await reading.held
    await lock()
    reading.release()
    await ahead
    await unlock(vaultPassword)
    await review()

    expect(hexReads(txidOf(coin))).toBe(2)
  })
})
