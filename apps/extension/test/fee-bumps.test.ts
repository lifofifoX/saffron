import {
  changeWindowFullMessage,
  childChangeMessage,
  childRateMessage,
  consolidationSizeMessage,
  gapLimit,
  speedUpMovesMessage,
} from '@saffron/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveContact } from '../src/background/services/address-book'
import { setOutpointLocked } from '../src/background/services/coin-control'
import {
  lockedCoinMessage,
  nothingToCancelMessage,
  notOwnSendMessage,
  replacedMessage,
} from '../src/background/services/fee-bumps'
import { recordPendingSpends } from '../src/background/services/pending-spends'
import { chooseOrdinalsAddress, newOrdinalsAddress } from '../src/background/services/receive'
import {
  changeMovedMessage,
  confirmSend,
  parentGoneMessage,
  prepareBitcoinSend,
  prepareCancel,
  prepareChild,
  prepareConsolidation,
  prepareInscriptionSend,
  prepareSpeedUp,
  spentMeanwhileMessage,
} from '../src/background/services/send'
import {
  ancestorsMessage,
  confirmedMessage,
  descendantsMessage,
  goneMessage,
} from '../src/background/services/stuck-transactions'
import { syncActiveWallet } from '../src/background/services/sync'
import {
  addPrivateKeyWallet,
  requireActiveWallet,
  selectWallet,
} from '../src/background/services/wallets'
import { updateAccountState } from '../src/background/state/state-store'
import { externalAddress, type FakeChain, fakeInscriptionId } from './fake-chain'
import {
  activeAccountState,
  changeAddressOf,
  ordinalsAddress,
  paymentAddress,
  send,
  startWallet,
} from './service-setup'

let chain: FakeChain

beforeEach(async () => {
  chain = await startWallet()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function bump(txid: string, feeRate = 5) {
  return { txid, feeRate, pathIndex: null, preimages: [] }
}

async function sentBitcoin(amount = '10000'): Promise<string> {
  const { txid } = await confirmSend((await send(amount)).planId)

  chain.applyBroadcast(txid)

  return txid
}

describe('speeding up a send', () => {
  it('keeps the original payout and change address when the contact’s wallet has since been imported', async () => {
    const sender = await requireActiveWallet()
    await saveContact({ name: 'Savings', bitcoinAddress: externalAddress, ordinalsAddress: null })
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    const txid = await sentBitcoin()
    await addPrivateKeyWallet({
      name: 'Savings',
      privateKey: '1'.padStart(64, '0'),
      scriptType: 'p2wpkh',
    })
    expect(await paymentAddress('receive', 0)).toBe(externalAddress)
    await selectWallet(sender.id)
    const preview = await prepareSpeedUp(bump(txid))

    expect(preview.bump).toMatchObject({ kind: 'speed-up', txid, packageFeeRate: null })
    expect(preview.needsRecipientCheck).toBe(false)
    expect(preview.feeRate).toBeGreaterThanOrEqual(5)
    expect(preview.outputs).toEqual([
      { address: externalAddress, value: '10000', kind: 'recipient', own: false },
      {
        address: await paymentAddress('change', 0),
        value: String(90_000n - BigInt(preview.fee)),
        kind: 'change',
        own: false,
      },
    ])

    const replacement = await confirmSend(preview.planId)

    expect((await activeAccountState()).sent).toEqual([
      { txid, change: 1, replaced: true },
      { txid: replacement.txid, change: 1 },
    ])
    await expect(prepareCancel(bump(txid))).rejects.toThrow(replacedMessage)
    expect((await activeAccountState()).reservedChangeIndex).toBe(0)
  })

  it('takes no further change address however often a send is sped up', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    let txid = await sentBitcoin()

    for (const feeRate of [5, 10, 15]) {
      const preview = await prepareSpeedUp(bump(txid, feeRate))
      const replacement = await confirmSend(preview.planId)

      expect(changeAddressOf(preview)).toBe(await paymentAddress('change', 0))
      chain.drop(txid)
      chain.applyBroadcast(replacement.txid)
      txid = replacement.txid
    }

    const { used } = await syncActiveWallet()

    expect(used.change).toEqual([0])
    expect((await activeAccountState()).reservedChangeIndex).toBe(0)
  })

  it('speeds a send up while reservations hold every change address in the window', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    const txid = await sentBitcoin()
    const wallet = await requireActiveWallet()

    await syncActiveWallet()
    await updateAccountState(wallet.id, 'regtest', (current) => ({
      ...current,
      reservedChangeIndex: gapLimit,
    }))

    await expect(send('10000')).rejects.toThrow(changeWindowFullMessage)

    const preview = await prepareSpeedUp(bump(txid))

    expect(changeAddressOf(preview)).toBe(await paymentAddress('change', 0))
    await expect(confirmSend(preview.planId)).resolves.toMatchObject({
      txid: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
  })

  it('takes fresh change when the send it replaces paid none', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const txid = await sentBitcoin('max')

    chain.fund(await paymentAddress('receive', 1), 20_000n)
    await syncActiveWallet()

    const preview = await prepareSpeedUp(bump(txid))

    expect(changeAddressOf(preview)).toBe(await paymentAddress('change', 0))
    expect((await activeAccountState()).reservedChangeIndex).toBe(-1)
    await confirmSend(preview.planId)
    expect((await activeAccountState()).reservedChangeIndex).toBe(0)
  })

  it('refuses a send paying change the user locked, since the lock would stay behind', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    const txid = await sentBitcoin()

    await syncActiveWallet()
    await setOutpointLocked(`${txid}:1`, true)

    await expect(prepareSpeedUp(bump(txid))).rejects.toThrow(lockedCoinMessage)
  })

  it('shows a pending send Saffron built as one it can replace', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    const txid = await sentBitcoin()
    const { snapshot } = await syncActiveWallet()
    const entry = snapshot.activity.find((activity) => activity.txid === txid)

    expect(entry?.bump).toMatchObject({ speedUp: 'speed-up', cancellable: true })
    expect(entry?.bump?.feeRate).toBeGreaterThan(0)
  })

  it("refuses a transaction Saffron didn't build, one already spent, and one in a block", async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 100_000n)
    const other = chain.fund(await paymentAddress('receive', 1), 100_000n)

    await syncActiveWallet()
    await expect(prepareSpeedUp(bump(chain.spendInMempool(other)))).rejects.toThrow(
      notOwnSendMessage,
    )

    const txid = await sentBitcoin()

    expect(coin).not.toContain(txid)
    chain.spendInMempool(`${txid}:0`)
    await expect(prepareSpeedUp(bump(txid))).rejects.toThrow(descendantsMessage)

    chain.mine()
    await expect(prepareCancel(bump(txid))).rejects.toThrow(confirmedMessage)
  })

  it('reads the send and its raw form together, and its coins while its outputs are checked', async () => {
    const coin = chain.fund(await paymentAddress('receive', 0), 100_000n)

    await syncActiveWallet()

    const txid = await sentBitcoin()
    const asked = (path: string) => chain.requests.some((url) => url.endsWith(path))
    const transaction = chain.hold(`tx/${txid}`)
    const outputs = chain.hold(`txs/outspends?txids=${txid}`)
    const prepared = prepareSpeedUp(bump(txid))

    await transaction.held
    await vi.waitFor(() => expect(asked(`tx/${txid}/hex`)).toBe(true))
    transaction.release()

    await outputs.held
    await vi.waitFor(() => expect(asked(`txs/outspends?txids=${coin.split(':')[0]}`)).toBe(true))
    outputs.release()

    await expect(prepared).resolves.toBeDefined()
  })

  it('says a send is gone, or its outputs spent, whatever the read beside that came to', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)
    await syncActiveWallet()

    const txid = await sentBitcoin()
    const outputs = chain.hold(`txs/outspends?txids=${txid}`)

    chain.spendInMempool(`${txid}:0`)
    chain.setOrdDown(true)

    const spent = prepareSpeedUp(bump(txid))

    spent.catch(() => undefined)
    await outputs.held
    await new Promise((resolve) => setTimeout(resolve, 20))
    outputs.release()
    await expect(spent).rejects.toThrow(descendantsMessage)

    chain.setOrdDown(false)
    chain.drop(txid)
    await expect(prepareSpeedUp(bump(txid))).rejects.toThrow(goneMessage)
  })

  it('adds plain bitcoin to a send of everything, never a coin carrying an inscription', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const txid = await sentBitcoin('max')
    const inscribed = chain.fund(await paymentAddress('receive', 1), 80_000n)

    chain.inscribe(inscribed, fakeInscriptionId('payment'))
    await expect(prepareSpeedUp(bump(txid))).rejects.toThrow(
      'Not enough plain bitcoin to pay this fee',
    )

    chain.fund(await paymentAddress('receive', 2), 20_000n)
    await syncActiveWallet()

    const preview = await prepareSpeedUp(bump(txid))

    expect(preview.inputs).toHaveLength(2)
    expect(preview.outputs.map((output) => output.kind)).toEqual(['recipient', 'change'])

    const added = preview.inputs[1]?.outpoint ?? ''
    const scope = { walletId: (await requireActiveWallet()).id, network: 'regtest' as const }

    await recordPendingSpends(scope, 'f'.repeat(64), [added])
    await expect(confirmSend(preview.planId)).rejects.toThrow(spentMeanwhileMessage)
  })

  it('keeps an inscription on its output', async () => {
    const inscription = fakeInscriptionId('sent')

    chain.inscribe(chain.fund(await ordinalsAddress(), 10_000n), inscription)
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    const { txid } = await confirmSend(
      (
        await prepareInscriptionSend({
          inscriptionId: inscription,
          recipient: externalAddress,
          feeRate: 2,
          pathIndex: null,
          preimages: [],
        })
      ).planId,
    )

    chain.applyBroadcast(txid)

    const preview = await prepareSpeedUp(bump(txid, 10))

    expect(preview.kind).toBe('inscription')
    expect(preview.outputs[0]).toEqual({
      address: externalAddress,
      value: '10000',
      kind: 'inscription',
      own: false,
    })

    const cancel = await prepareCancel(bump(txid, 10))

    expect(cancel.outputs.map(({ address, value, kind }) => [address, value, kind])).toEqual([
      [await ordinalsAddress(), '10000', 'inscription'],
      [await paymentAddress('change', 1), expect.any(String), 'change'],
    ])
  })
})

describe('cancelling a send', () => {
  it('cancels a send that spent a coin the user locked and picked', async () => {
    const locked = chain.fund(await paymentAddress('receive', 0), 100_000n)

    chain.fund(await paymentAddress('receive', 1), 100_000n)
    await setOutpointLocked(locked, true)

    const sent = await prepareBitcoinSend({
      recipient: externalAddress,
      amount: '10000',
      feeRate: 1,
      pathIndex: null,
      preimages: [],
      coins: { outpoints: [locked], confirmed: [locked], confirmedPending: [] },
    })
    const { txid } = await confirmSend(sent.planId)

    chain.applyBroadcast(txid)

    const preview = await prepareCancel(bump(txid))

    expect(preview.inputs.map((input) => input.outpoint)).toContain(locked)
    expect((await confirmSend(preview.planId)).txid).toMatch(/^[0-9a-f]{64}$/)
  })

  it('pays its coins back to fresh change', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    const txid = await sentBitcoin()
    const preview = await prepareCancel(bump(txid))

    expect(preview.bump).toMatchObject({ kind: 'cancel', txid })
    expect(preview.recipient).toBe(await paymentAddress('change', 1))
    expect(preview.outputs).toEqual([
      {
        address: await paymentAddress('change', 1),
        value: String(100_000n - BigInt(preview.fee)),
        kind: 'change',
        own: false,
      },
    ])
    expect(preview.leaving).toBe(preview.fee)
  })

  // Moving plain bitcoin off the ordinals address pays only the wallet, and its fee comes out of
  // the protected coin, so no faster fee keeps that coin's SATS: only a cancel replaces it.
  it("takes back a protected coin a send to the wallet's own address spent on its fee", async () => {
    const ordinals = await ordinalsAddress()
    const stray = chain.fund(ordinals, 40_000n)

    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const moved = await prepareBitcoinSend({
      recipient: await paymentAddress('receive', 1),
      amount: 'max',
      feeRate: 1,
      pathIndex: null,
      preimages: [],
      coins: { outpoints: [stray], confirmed: [stray], confirmedPending: [] },
    })
    const { txid } = await confirmSend(moved.planId)

    chain.applyBroadcast(txid)

    expect((await activeAccountState()).sent).toEqual([
      { txid, change: null, feeTookAssetSats: true },
    ])

    const { snapshot } = await syncActiveWallet()

    expect(snapshot.activity.find((activity) => activity.txid === txid)?.bump).toMatchObject({
      speedUp: 'speed-up',
      cancellable: true,
    })
    await expect(prepareSpeedUp(bump(txid))).rejects.toThrow(speedUpMovesMessage)

    const preview = await prepareCancel(bump(txid))

    expect(preview.outputs[0]).toEqual({
      address: ordinals,
      value: '40000',
      kind: 'recipient',
      own: true,
    })
  })

  it('takes a protected coin back to the primary protected address', async () => {
    const stray = chain.fund(await ordinalsAddress(), 40_000n)

    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const moved = await prepareBitcoinSend({
      recipient: await paymentAddress('receive', 1),
      amount: 'max',
      feeRate: 1,
      pathIndex: null,
      preimages: [],
      coins: { outpoints: [stray], confirmed: [stray], confirmedPending: [] },
    })
    const { txid } = await confirmSend(moved.planId)

    chain.applyBroadcast(txid)
    await syncActiveWallet()
    await newOrdinalsAddress()
    await chooseOrdinalsAddress({ index: 1 })

    const preview = await prepareCancel(bump(txid))

    expect(preview.outputs[0]).toEqual({
      address: await ordinalsAddress(1),
      value: '40000',
      kind: 'recipient',
      own: true,
    })
  })
})

describe('bumping a send that spent a pending coin picked by hand', () => {
  async function sentPicked(amount: string, withPlain: boolean) {
    const plain = chain.fund(await paymentAddress('receive', 0), 50_000n)
    const parent = chain.payInMempool(
      chain.fund(externalAddress, 20_000n),
      await paymentAddress('receive', 1),
    )
    const arriving = `${parent}:0`
    const preview = await prepareBitcoinSend({
      recipient: externalAddress,
      amount,
      feeRate: 1,
      pathIndex: null,
      preimages: [],
      coins: {
        outpoints: withPlain ? [arriving, plain] : [arriving],
        confirmed: [],
        confirmedPending: [arriving],
      },
    })
    const { txid } = await confirmSend(preview.planId)

    chain.applyBroadcast(txid)

    return { txid, arriving, plain }
  }

  it('speeds it up from the change a plain coin beside it left, and still warns of the pending coin', async () => {
    const { txid, arriving, plain } = await sentPicked('30000', true)
    const faster = await prepareSpeedUp(bump(txid, 10))

    expect(faster.inputs.map(({ outpoint, pendingLeaves }) => [outpoint, pendingLeaves])).toEqual([
      [arriving, true],
      [plain, false],
    ])
    expect(faster.outputs[0]).toMatchObject({ address: externalAddress, value: '30000' })
    expect(faster.feeRate).toBeGreaterThanOrEqual(10)
  })

  it('refuses to speed it up when its fee took the pending coin SATS, and cancels it instead', async () => {
    const { txid, arriving } = await sentPicked('max', false)

    expect((await activeAccountState()).sent).toEqual([
      { txid, change: null, feeTookAssetSats: true },
    ])
    await expect(prepareSpeedUp(bump(txid, 10))).rejects.toThrow(speedUpMovesMessage)

    const cancelled = await prepareCancel(bump(txid, 10))

    expect(cancelled.inputs[0]?.outpoint).toBe(arriving)
    expect(cancelled.inputs.some((input) => input.pendingLeaves)).toBe(false)
  })
})

describe('speeding up a transaction that pays the wallet', () => {
  async function incoming(address: string): Promise<string> {
    return chain.payInMempool(chain.fund(externalAddress, 20_000n), address)
  }

  it('returns an ordinals coin whole, with plain bitcoin paying for both', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const txid = await incoming(await ordinalsAddress())
    const { snapshot } = await syncActiveWallet()

    expect(snapshot.activity.find((entry) => entry.txid === txid)?.bump).toMatchObject({
      speedUp: 'child',
      cancellable: false,
    })

    const preview = await prepareChild(bump(txid, 20))

    if (preview.bump?.kind !== 'child') throw new Error('Not a child')

    expect(preview.bump.packageFeeRate).toBeGreaterThanOrEqual(20)
    expect(preview.inputs[0]?.outpoint).toBe(`${txid}:0`)
    expect(preview.inputs.some((input) => input.pendingLeaves)).toBe(false)
    expect(preview.outputs.map(({ address, value, kind }) => [address, value, kind])).toEqual([
      [await ordinalsAddress(), '19000', 'recipient'],
      [await paymentAddress('change', 0), expect.any(String), 'change'],
    ])

    const child = await confirmSend(preview.planId)

    expect((await activeAccountState()).sent).toEqual([
      { txid: child.txid, change: 1, paysFor: txid },
    ])

    chain.applyBroadcast(child.txid)

    const after = (await syncActiveWallet()).snapshot.activity
    const bumpOf = (entryTxid: string) => after.find((entry) => entry.txid === entryTxid)?.bump

    expect(bumpOf(txid)).toBeNull()
    expect(bumpOf(child.txid)).toMatchObject({
      speedUp: 'speed-up',
      cancellable: false,
      withParent: true,
    })
    expect(bumpOf(child.txid)?.feeRate).toBeGreaterThanOrEqual(20)
    expect(bumpOf(child.txid)?.feeRate).toBeLessThan(preview.feeRate)
    await expect(prepareCancel(bump(child.txid, 30))).rejects.toThrow(nothingToCancelMessage)

    const faster = await prepareSpeedUp(bump(child.txid, 40))

    expect(faster.outputs[0]).toEqual({
      address: await ordinalsAddress(),
      value: '19000',
      kind: 'recipient',
      own: true,
    })
    expect(faster.feeRate).toBeGreaterThan(40)
    // The coin it came for goes back whole again, so Review has no pending coin to warn of.
    expect(faster.inputs[0]?.outpoint).toBe(`${txid}:0`)
    expect(faster.inputs.some((input) => input.pendingLeaves)).toBe(false)

    if (faster.bump?.kind !== 'speed-up') throw new Error('Not a speed up')

    expect(faster.bump.stuckFeeRate).toBeGreaterThanOrEqual(20)
    expect(faster.bump.stuckFeeRate).toBeLessThan(40)
    expect(faster.bump.packageFeeRate).toBeGreaterThanOrEqual(40)
  })

  it('refuses a coin the user locked, since the lock would stay behind', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const txid = await incoming(await paymentAddress('receive', 1))

    await syncActiveWallet()
    await setOutpointLocked(`${txid}:0`, true)

    const { snapshot } = await syncActiveWallet()

    expect(snapshot.activity.find((entry) => entry.txid === txid)?.bump).toBeNull()
    await expect(prepareChild(bump(txid, 20))).rejects.toThrow(lockedCoinMessage)
  })

  it('drops a child whose parent a block took before it was confirmed', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const txid = await incoming(await ordinalsAddress())
    const preview = await prepareChild(bump(txid, 20))

    chain.mine()
    await expect(confirmSend(preview.planId)).rejects.toThrow(parentGoneMessage)
  })

  it('never pays a change address twice', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const txid = await incoming(await paymentAddress('change', 0))
    const { snapshot } = await syncActiveWallet()

    expect(snapshot.activity.find((entry) => entry.txid === txid)?.bump).toBeNull()
    await expect(prepareChild(bump(txid, 20))).rejects.toThrow(childChangeMessage)
  })

  it('returns a payment coin whole to fresh change, never merged with other bitcoin', async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const txid = await incoming(await paymentAddress('receive', 1))
    const preview = await prepareChild(bump(txid, 20))

    expect(preview.outputs).toEqual([
      { address: await paymentAddress('change', 0), value: '19000', kind: 'recipient', own: true },
      {
        address: await paymentAddress('change', 1),
        value: String(50_000n - BigInt(preview.fee)),
        kind: 'change',
        own: false,
      },
    ])

    const child = await confirmSend(preview.planId)

    expect((await activeAccountState()).reservedChangeIndex).toBe(1)
    expect((await activeAccountState()).sent).toEqual([
      { txid: child.txid, change: 1, paysFor: txid },
    ])
  })

  it("refuses a child whose coin's fresh change a sync found used since", async () => {
    chain.fund(await paymentAddress('receive', 0), 50_000n)

    const txid = await incoming(await paymentAddress('receive', 1))
    const preview = await prepareChild(bump(txid, 20))

    chain.fund(await paymentAddress('change', 0), 1_000n)
    await syncActiveWallet()

    await expect(confirmSend(preview.planId)).rejects.toThrow(changeMovedMessage)
  })

  it('returns the coin whole on a single-address wallet', async () => {
    await addPrivateKeyWallet({
      name: 'Key',
      privateKey: '01'.padStart(64, '0'),
      scriptType: 'p2tr',
    })

    const address = await ordinalsAddress()

    chain.fund(address, 50_000n)

    const txid = await incoming(address)
    const preview = await prepareChild(bump(txid, 20))

    expect(preview.outputs.map(({ address, value, kind }) => [address, value, kind])).toEqual([
      [address, '19000', 'recipient'],
      [address, String(50_000n - BigInt(preview.fee)), 'change'],
    ])
  })

  it('refuses a rate the transaction pays, one waiting on another, and no plain bitcoin', async () => {
    const txid = await incoming(await ordinalsAddress())

    await expect(prepareChild(bump(txid, 20))).rejects.toThrow(
      'Not enough plain bitcoin to pay this fee',
    )

    chain.fund(await paymentAddress('receive', 0), 50_000n)
    await syncActiveWallet()
    await expect(prepareChild(bump(txid, 2))).rejects.toThrow(childRateMessage)

    const waiting = chain.payInMempool(
      `${chain.spendInMempool(chain.fund(externalAddress, 30_000n))}:0`,
      await ordinalsAddress(),
    )

    await expect(prepareChild(bump(waiting, 20))).rejects.toThrow(ancestorsMessage)
  })
})

describe('combining coins', () => {
  const request = { feeRate: 2, pathIndex: null, preimages: [] }

  it('combines plain coins into one at fresh change, leaving every other coin', async () => {
    const first = chain.fund(await paymentAddress('receive', 0), 30_000n)
    const second = chain.fund(await paymentAddress('receive', 1), 20_000n)
    const inscribed = chain.fund(await paymentAddress('receive', 2), 40_000n)
    const locked = chain.fund(await paymentAddress('receive', 4), 40_000n)

    chain.fund(await ordinalsAddress(), 40_000n)
    chain.fund(await paymentAddress('receive', 5), 40_000n, { confirmed: false })
    chain.inscribe(inscribed, fakeInscriptionId('payment'))
    await setOutpointLocked(locked, true)

    const preview = await prepareConsolidation(request)

    expect(preview.bump).toEqual({ kind: 'consolidate' })
    expect(preview.inputs.map((input) => input.outpoint).sort()).toEqual([first, second].sort())
    expect(preview.outputs).toEqual([
      {
        address: await paymentAddress('change', 0),
        value: String(50_000n - BigInt(preview.fee)),
        kind: 'change',
        own: false,
      },
    ])

    const { txid } = await confirmSend(preview.planId)

    expect((await activeAccountState()).sent).toEqual([{ txid, change: 0 }])

    chain.applyBroadcast(txid)
    await expect(prepareCancel(bump(txid))).rejects.toThrow(nothingToCancelMessage)
    await expect(prepareSpeedUp(bump(txid))).resolves.toMatchObject({
      bump: { kind: 'speed-up', txid },
    })
  })

  it('needs two plain coins', async () => {
    chain.fund(await paymentAddress('receive', 0), 30_000n)

    await expect(prepareConsolidation(request)).rejects.toThrow(consolidationSizeMessage)
  })
})
