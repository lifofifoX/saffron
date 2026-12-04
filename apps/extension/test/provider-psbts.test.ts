import {
  gapLimit,
  maximumInscriptionsPerCoin,
  mayHaveGoneOutMessage,
  networks,
  outpointOf,
  parseAddress,
  parsePrivateKey,
  type WalletUtxo,
} from '@saffron/core'
import { providerErrorCodes } from '@saffron/provider'
import { base64, hex } from '@scure/base'
import { p2wpkh, Script, SigHash, Transaction } from '@scure/btc-signer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { approvalView, approve, rejectApproval } from '../src/background/provider/approvals'
import { lockedMessage } from '../src/background/provider/connections'
import { providerHandlers } from '../src/background/provider/provider-handlers'
import {
  maximumPsbts,
  maximumSighashTypes,
  maximumToSignInputs,
} from '../src/background/provider/psbt-params'
import { chainFailure } from '../src/background/provider/site-failures'
import { pausedSiteMessage } from '../src/background/provider/site-pauses'
import { setOutpointLocked } from '../src/background/services/coin-control'
import { recordPendingSpends } from '../src/background/services/pending-spends'
import * as psbtSigning from '../src/background/services/psbt-signing'
import {
  reviewSitePsbts,
  signReviewedPsbts,
  takeSignedForSite,
} from '../src/background/services/psbt-signing'
import { checkActivityFirst, spentMeanwhileMessage } from '../src/background/services/send'
import { lock, unlock } from '../src/background/services/session'
import { siteWindow } from '../src/background/services/site-window'
import {
  invalidateSync,
  otherWalletMessage,
  recentSyncResult,
  syncActiveWallet,
} from '../src/background/services/sync'
import {
  addPrivateKeyWallet,
  requireActiveWallet,
  selectWallet,
} from '../src/background/services/wallets'
import { maximumSyncAgeMilliseconds } from '../src/shared/sync-age'
import { esploraUrl, externalAddress, type FakeChain, fakeInscriptionId } from './fake-chain'
import {
  call,
  callWbip,
  connect,
  failureOf,
  origin,
  page,
  stopWatching,
  waitingRequest,
  watchApprovalWindows,
} from './provider-harness'
import {
  activeAccountState,
  ordinalsAddress,
  paymentAddress,
  startWallet,
  vaultPassword,
} from './service-setup'

let chain: FakeChain

const listingSighash = SigHash.SINGLE_ANYONECANPAY
const network = networks.regtest

async function coin(outpoint: string): Promise<WalletUtxo> {
  invalidateSync()

  const found = (await syncActiveWallet()).utxos.find((utxo) => outpointOf(utxo) === outpoint)

  if (!found) throw new Error(`${outpoint} isn't the wallet's`)

  return found
}

function inputOf(
  utxo: { txid: string; vout: number; value: bigint; scriptPubKey: string },
  fields = {},
) {
  return {
    txid: utxo.txid,
    index: utxo.vout,
    witnessUtxo: { script: hex.decode(utxo.scriptPubKey), amount: utxo.value },
    ...fields,
  }
}

function pay(transaction: Transaction, address: string, value: bigint): void {
  transaction.addOutput({ script: parseAddress(address, network).scriptPubKey, amount: value })
}

function psbtHex(build: (transaction: Transaction) => void): string {
  const transaction = new Transaction({ allowUnknownOutputs: true })

  build(transaction)

  return hex.encode(transaction.toPSBT())
}

// Asks, shows the window and approves it, as the user would.
async function approved(method: 'signPsbt' | 'signPsbts' | 'pushTx' | 'pushPsbt', params: unknown) {
  const answer = call(method, params)
  const requestId = await waitingRequest(page.requests.length + 1)
  const view = await approvalView(requestId)

  if (view.kind !== 'refused')
    await approve(requestId, { walletId: (await requireActiveWallet()).id })
  else await rejectApproval(requestId)

  return { view, answer: await answer.catch((error: unknown) => error) }
}

// Saffron locks while the next read of the chain is under way.
function lockDuringNextRead(): void {
  const answerRequest = chain.fetch.getMockImplementation()

  if (!answerRequest) throw new Error('The fake chain answers every request')

  chain.fetch.mockImplementationOnce(async (url, init) => {
    await lock()

    return answerRequest(url, init)
  })
}

function completedTxid(psbt: unknown): string {
  return Transaction.fromRaw(Transaction.fromPSBT(hex.decode(psbt as string)).extract()).id
}

async function foreignTransactionHex(recipient = externalAddress): Promise<string> {
  const [txid = ''] = chain.fund(recipient, 5_000n).split(':')

  return (await fetch(`${esploraUrl}tx/${txid}/hex`)).text()
}

async function refusal(method: 'signPsbt' | 'pushPsbt', params: unknown) {
  const { view, answer } = await approved(method, params)

  return { view, failure: await failureOf(Promise.reject(answer)) }
}

beforeEach(async () => {
  chain = await startWallet()
  watchApprovalWindows()
  await connect()
})

afterEach(stopWatching)

it('withholds signatures if ord identifies an inscription after the window opens', async () => {
  const point = chain.fund(await paymentAddress('receive', 0), 10_000n, { confirmed: false })
  chain.inscribe(point, fakeInscriptionId('indexed during approval'))
  const pending = await coin(point)
  const psbt = psbtHex((transaction) => {
    transaction.addInput(inputOf(pending))
    transaction.addOutput({ script: Script.encode(['RETURN']), amount: 10_000n })
  })
  const answer = failureOf(call('signPsbt', { psbt }))
  const id = await waitingRequest(page.requests.length + 1)
  expect(await approvalView(id)).toMatchObject({
    kind: 'sign-psbt',
    psbts: [{ ownNotices: expect.arrayContaining([expect.stringMatching(/pending/i)]) }],
  })

  chain.mine()
  await expect(approve(id, { walletId: (await requireActiveWallet()).id })).rejects.toThrow(
    /changed.*ask the site again/i,
  )
  await rejectApproval(id)
  expect(await answer).toMatchObject({ code: providerErrorCodes.userRejected })
  expect((await approved('signPsbt', { psbt })).view).toMatchObject({
    psbts: [
      { ownNotices: expect.arrayContaining([expect.stringMatching(/output with no address/)]) },
    ],
  })
})

it('warns before broadcasting when ord identifies an inscription after signing', async () => {
  const payment = await paymentAddress('receive', 0)
  const sentPoint = chain.fund(payment, 50_000n, { confirmed: false })
  const sentId = fakeInscriptionId('identified at the recipient')
  chain.inscribe(sentPoint, sentId)
  const first = await coin(sentPoint)
  const change = await paymentAddress('change', 0)
  const ownPoint = chain.fund(await ordinalsAddress(), 5_000n, { confirmed: false })
  const ownId = fakeInscriptionId('moved to change')
  chain.inscribe(ownPoint, ownId)
  const own = await coin(ownPoint)
  const point = chain.fund(payment, 10_000n, { confirmed: false })
  const lostIds = Array.from({ length: maximumInscriptionsPerCoin + 1 }, (_, i) =>
    fakeInscriptionId(`indexed before push ${i}`),
  )
  for (const id of lostIds) chain.inscribe(point, id)
  const pending = await coin(point)
  const psbt = psbtHex((transaction) => {
    transaction.addInput(inputOf(first))
    transaction.addInput(inputOf(own))
    transaction.addInput(inputOf(pending))
    pay(transaction, externalAddress, first.value)
    pay(transaction, change, own.value)
  })
  const signed = await approved('signPsbt', { psbt })
  expect(signed.view).toMatchObject({
    psbts: [{ ownNotices: expect.arrayContaining([expect.stringMatching(/pending/i)]) }],
  })

  await recentSyncResult(0)
  chain.mine()
  const pushed = await approved('pushPsbt', { psbt: signed.answer })
  expect(pushed.view).toMatchObject({
    kind: 'broadcast',
    inscriptionWarnings: [],
    inscriptionTransfers: [
      {
        input: 2,
        address: null,
        message: "Input 2's inscriptions would be lost to the fee",
        inscriptions: lostIds
          .slice(0, maximumInscriptionsPerCoin)
          .map((id, i) => ({ id, number: i + 2 })),
        inscriptionCount: lostIds.length,
      },
      {
        input: 0,
        address: externalAddress,
        message: 'Your inscription on input 0 goes to someone else',
        inscriptions: [{ id: sentId, number: 0 }],
        inscriptionCount: 1,
      },
      {
        input: 1,
        address: change,
        inscriptions: [{ id: ownId, number: 1 }],
        inscriptionCount: 1,
        message:
          'Your inscription on input 1 goes to one of your payment addresses, where it can go out with a payment',
      },
    ],
  })
  expect(pushed.answer).toBe(completedTxid(signed.answer))
})

it('refreshes an inscription’s broadcast destination when a missing earlier parent appears', async () => {
  const funding = chain.fund(externalAddress, 2_000n)
  const parent = chain.payInMempool(funding, externalAddress)
  chain.drop(parent)
  const point = chain.fund(await ordinalsAddress(), 10_000n)
  const id = fakeInscriptionId('unknown destination')
  chain.inscribe(point, id)
  const transaction = new Transaction()
  transaction.addInput({ txid: parent, index: 0 })
  transaction.addInput(inputOf(await coin(point)))
  pay(transaction, externalAddress, 10_000n)

  const params = { options: { rawtx: hex.encode(transaction.unsignedTx) } }
  const answer = failureOf(call('pushTx', params))
  const requestId = await waitingRequest(page.requests.length + 1)
  expect(await approvalView(requestId)).toMatchObject({
    kind: 'broadcast',
    fee: null,
    inscriptionTransfers: [
      {
        input: 1,
        address: null,
        message: expect.stringContaining("couldn't trace"),
        inscriptions: [{ id, number: 0 }],
        inscriptionCount: 1,
      },
    ],
  })
  chain.payInMempool(funding, externalAddress)
  chain.mine()
  await expect(approve(requestId, { walletId: (await requireActiveWallet()).id })).rejects.toThrow(
    /changed.*ask the site again/i,
  )
  expect(chain.requests).not.toContain(`${esploraUrl}tx`)
  await rejectApproval(requestId)
  await answer
  expect((await approved('pushTx', params)).view).toMatchObject({
    fee: { amount: '1000' },
    inscriptionTransfers: [{ input: 1, message: expect.stringContaining('lost to the fee') }],
  })
})

describe('signing a listing', () => {
  it('shows the inscription and price, signs it alone and remembers it', async () => {
    const outpoint = chain.fund(await ordinalsAddress(), 10_000n)
    const inscription = fakeInscriptionId('listed')

    chain.inscribe(outpoint, inscription)

    const inscribed = await coin(outpoint)
    const price = await paymentAddress('receive', 0)
    const buyerOutput = await paymentAddress('receive', 1)
    const listing = psbtHex((transaction) => {
      transaction.addInput(inputOf(inscribed, { sighashType: listingSighash }))
      pay(transaction, price, 50_000n)
      pay(transaction, buyerOutput, 1_000n)
    })
    const { view, answer } = await approved('signPsbt', { psbt: listing })

    expect(view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          commitment: 'listing',
          listings: [
            {
              outpoint,
              value: '10000',
              inscriptions: [{ id: inscription, number: 0 }],
              inscriptionCount: 1,
              payment: { address: price, value: '50000', own: 'receive' },
            },
          ],
          earlierListings: [],
        },
      ],
    })

    const signed = Transaction.fromPSBT(hex.decode(answer as string))

    expect(signed.getInput(0).finalScriptWitness?.[0]?.at(-1)).toBe(listingSighash)
    const account = await activeAccountState()
    expect(account.reservedReceiveIndexes).toEqual([0])
    expect(account.listings).toEqual([
      expect.objectContaining({ outpoint, address: price, value: '50000' }),
    ])

    const again = await approved('signPsbt', { psbt: listing, options: { autoFinalized: false } })

    expect(again.view).toMatchObject({ psbts: [{ earlierListings: [{ price: '50000' }] }] })
    expect(
      Transaction.fromPSBT(hex.decode(again.answer as string)).getInput(0).tapKeySig,
    ).toBeDefined()
  })

  it('rechecks a previously signed wallet inscription before approving an ANYONECANPAY payment', async () => {
    const payment = await paymentAddress('receive', 0)
    const point = chain.fund(await ordinalsAddress(), 10_000n, { confirmed: false })
    const inscription = fakeInscriptionId('earlier listing')
    chain.inscribe(point, inscription)
    const listed = await coin(point)
    const funding = await coin(chain.fund(payment, 50_000n))
    const listing = psbtHex((transaction) => {
      transaction.addInput(inputOf(listed, { sighashType: listingSighash }))
      pay(transaction, payment, 45_000n)
    })
    const sale = await approved('signPsbt', { psbt: listing })
    const signedListing = Transaction.fromPSBT(hex.decode(sale.answer as string))
    expect(signedListing.getInput(0).finalScriptWitness?.[0]?.at(-1)).toBe(listingSighash)
    const proposed = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding, { sighashType: SigHash.ALL_ANYONECANPAY }))
      pay(transaction, payment, 5_000n)
      transaction.addOutput(signedListing.getOutput(0))
      pay(transaction, externalAddress, 10_000n)
      transaction.addInput(signedListing.getInput(0))
    })
    const request = { psbt: proposed, options: { toSignInputs: [{ index: 0 }] } }
    const pending = failureOf(call('signPsbt', request))
    const id = await waitingRequest(page.requests.length + 1)
    expect(await approvalView(id)).toMatchObject({
      kind: 'sign-psbt',
      psbts: [{ inputs: [{ signs: true }, { own: true, signs: false, inscriptions: null }] }],
    })
    chain.mine()
    await expect(approve(id, { walletId: (await requireActiveWallet()).id })).rejects.toThrow(
      /changed.*ask the site again/i,
    )
    await rejectApproval(id)
    expect(await pending).toMatchObject({ code: providerErrorCodes.userRejected })

    chain.fetch.mockClear()
    const { view, answer } = await approved('signPsbt', request)
    const named = [{ id: inscription, number: 0 }]
    expect(view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          commitment: 'partial',
          inputs: [{ signs: true }, { own: true, signs: false, inscriptions: [inscription] }],
          outputs: [{}, {}, { address: externalAddress, inscriptions: named }],
          leavingInscriptions: [
            { input: 1, proposedOutput: 2, inscriptions: named, inscriptionCount: 1 },
          ],
        },
      ],
    })
    const signed = Transaction.fromPSBT(hex.decode(answer as string))
    expect(signed.getInput(0).finalScriptWitness?.[0]?.at(-1)).toBe(SigHash.ALL_ANYONECANPAY)
    expect(signed.getInput(1).finalScriptWitness).toEqual(
      signedListing.getInput(0).finalScriptWitness,
    )
    expect(chain.fetch.mock.calls.map(([url]) => String(url))).not.toContain(
      `${esploraUrl}tx/${listed.txid}/hex`,
    )
  })

  it('signs a listing of an inscription on a later protected address', async () => {
    const outpoint = chain.fund(await ordinalsAddress(3), 10_000n)

    chain.inscribe(outpoint, fakeInscriptionId('later'))

    const inscribed = await coin(outpoint)
    const price = await paymentAddress('receive', 0)
    const listing = psbtHex((transaction) => {
      transaction.addInput(inputOf(inscribed, { sighashType: listingSighash }))
      pay(transaction, price, 50_000n)
    })
    const { view, answer } = await approved('signPsbt', { psbt: listing })

    expect(inscribed.spend).toMatchObject({ kind: 'key', path: "m/86'/1'/0'/0/3" })
    expect(view).toMatchObject({ kind: 'sign-psbt', psbts: [{ listings: [{ outpoint }] }] })
    expect(
      Transaction.fromPSBT(hex.decode(answer as string)).getInput(0).finalScriptWitness,
    ).toBeDefined()
  })

  it('keeps the coin read and recognizes the next payout after a listing reserves an address', async () => {
    const outpoint = chain.fund(await ordinalsAddress(), 10_000n)

    chain.inscribe(outpoint, fakeInscriptionId('listed'))

    const inscribed = await coin(outpoint)
    const listingFor = (payout: string) =>
      psbtHex((transaction) => {
        transaction.addInput(inputOf(inscribed, { sighashType: listingSighash }))
        pay(transaction, payout, 50_000n)
      })

    await approved('signPsbt', { psbt: listingFor(await paymentAddress('receive', gapLimit - 1)) })

    const reads = chain.fetch.mock.calls.length

    await recentSyncResult(maximumSyncAgeMilliseconds)

    expect(chain.fetch.mock.calls.length).toBe(reads)

    const next = await paymentAddress('receive', gapLimit)
    expect(await call('getMarketDestinations', { purpose: 'payout', count: 1 })).toEqual([next])
    const { view } = await approved('signPsbt', { psbt: listingFor(next) })
    expect(view).toMatchObject({
      psbts: [{ listings: [{ payment: { address: next, own: 'receive' } }] }],
    })
    const broadcast = await approved('pushTx', {
      options: { rawtx: await foreignTransactionHex(next) },
    })
    expect(broadcast.view).toMatchObject({
      kind: 'broadcast',
      outputs: [{ address: next, own: 'receive' }],
    })
  })

  it('identifies direct conflicts when a payment shares inputs with two separate pairs', async () => {
    const outpoint = chain.fund(await ordinalsAddress(), 10_000n)

    chain.inscribe(outpoint, fakeInscriptionId('listed'))

    const inscribed = await coin(outpoint)
    const listingFor = (price: bigint) =>
      psbtHex((transaction) => {
        transaction.addInput(inputOf(inscribed, { sighashType: listingSighash }))
        pay(transaction, externalAddress, price)
      })
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const payment = psbtHex((transaction) => {
      transaction.addInput(inputOf(inscribed))
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 50_000n)
    })
    const spendFunding = (amount: bigint) =>
      psbtHex((transaction) => {
        transaction.addInput(inputOf(funding))
        pay(transaction, externalAddress, amount)
      })
    const { view, answer } = await approved('signPsbts', {
      psbts: [
        listingFor(50_000n),
        listingFor(600n),
        spendFunding(49_000n),
        spendFunding(48_000n),
        payment,
      ],
      options: [{}, {}, {}, {}, { toSignInputs: [{ index: 1 }] }],
    })

    expect(view).toMatchObject({
      kind: 'sign-psbt',
      psbts: ['2, 5', '1, 5', '4, 5', '3, 5', '1, 2, 3, 4'].map((peers) => ({
        sharesInput: true,
        ownNotices: expect.arrayContaining([
          expect.stringContaining(`Conflicts with PSBTs ${peers}.`),
        ]),
      })),
    })
    expect(answer).toHaveLength(5)
    expect((await activeAccountState()).listings.map(({ value }) => value)).toEqual([
      '50000',
      '600',
    ])
  })

  // Approving checks that the wallet is still the active one before it signs, and reads the
  // wallet's coins after, to drop the listings whose coins left. A switch between the two would
  // have it read the other wallet's coins, which are none of this one's.
  it('fails, and keeps every listing, when Saffron switches wallets as it signs', async () => {
    const outpoint = chain.fund(await ordinalsAddress(), 10_000n)

    chain.inscribe(outpoint, fakeInscriptionId('listed'))

    const inscribed = await coin(outpoint)
    const listing = psbtHex((transaction) => {
      transaction.addInput(inputOf(inscribed, { sighashType: listingSighash }))
      pay(transaction, externalAddress, 50_000n)
    })

    await approved('signPsbt', { psbt: listing })

    const lister = await requireActiveWallet()
    const reviewed = await reviewSitePsbts(lister, 'regtest', [
      { psbt: hex.decode(listing), toSign: null, finalize: true },
    ])

    await addPrivateKeyWallet({
      name: 'other',
      privateKey: '03'.padStart(64, '0'),
      scriptType: 'p2wpkh',
    })

    await expect(signReviewedPsbts(lister, 'regtest', reviewed)).rejects.toThrow(otherWalletMessage)

    await selectWallet(lister.id)

    expect((await activeAccountState()).listings).toEqual([expect.objectContaining({ outpoint })])
  })
})

describe('signing a whole transaction', () => {
  it('decodes a funding transaction once for two previous outputs', async () => {
    const txid = chain.payIn(
      [
        { address: externalAddress, value: 2_000n },
        { address: externalAddress, value: 3_000n },
      ],
      true,
    )
    // Start counting after the fake Esplora has computed its transaction metadata.
    const raw = chain.hold(`/tx/${txid}/hex`)
    const reading = psbtSigning.readPreviousOutputs([`${txid}:1`, `${txid}:0`], 'regtest')
    await raw.held
    const decode = vi.spyOn(Transaction, 'fromRaw')
    raw.release()
    try {
      const coins = await reading
      expect(coins.get(`${txid}:0`)?.value).toBe(2_000n)
      expect(coins.get(`${txid}:1`)?.value).toBe(3_000n)
      expect(decode).toHaveBeenCalledTimes(1)
    } finally {
      decode.mockRestore()
    }
    const missing = 'ff'.repeat(32)
    chain.fetch.mockClear()
    const values = await psbtSigning.readPreviousValues(
      [`${txid}:1`, `${missing}:0`, `${txid}:2`, `${txid}:0`],
      'regtest',
    )
    expect(values).toEqual(
      new Map([
        [`${txid}:1`, 3_000n],
        [`${txid}:0`, 2_000n],
      ]),
    )
    expect(chain.fetch.mock.calls.map(([url]) => String(url)).sort()).toEqual(
      [`${esploraUrl}tx/${txid}/hex`, `${esploraUrl}tx/${missing}/hex`].sort(),
    )
  })

  it('reads the other inputs’ coins, shows where their inscriptions land, and signs its own', async () => {
    const payment = await paymentAddress('receive', 0)
    const bumps = [chain.fund(payment, 600n), chain.fund(payment, 600n)]
    const funding = chain.fund(payment, 100_000n)
    const sellerCoin = chain.fund(externalAddress, 10_000n)
    const inscription = fakeInscriptionId('bought')

    chain.inscribe(sellerCoin, inscription)

    const [first, second, fundingCoin] = await Promise.all([...bumps, funding].map(coin))
    const [sellerTxid = '', sellerVout = '0'] = sellerCoin.split(':')
    const sellerScript = hex.encode(parseAddress(externalAddress, network).scriptPubKey)
    const ordinals = await ordinalsAddress()
    const buy = psbtHex((transaction) => {
      transaction.addInput(inputOf(first as WalletUtxo))
      transaction.addInput(inputOf(second as WalletUtxo))
      transaction.addInput(
        inputOf(
          {
            txid: sellerTxid,
            vout: Number(sellerVout),
            value: 10_000n,
            scriptPubKey: sellerScript,
          },
          { sighashType: listingSighash },
        ),
      )
      transaction.addInput(inputOf(fundingCoin as WalletUtxo))
      pay(transaction, payment, 1_200n)
      pay(transaction, ordinals, 10_000n)
      pay(transaction, externalAddress, 50_000n)
      pay(transaction, payment, 49_000n)
    })
    const { view, answer } = await approved('signPsbt', { psbt: base64.encode(hex.decode(buy)) })

    expect(view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          commitment: 'whole',
          fee: '1000',
          outputs: [
            { own: 'receive' },
            // The site chose what the wallet buys, so ord is asked for its number too.
            {
              own: 'ordinals',
              inscriptions: [{ id: inscription, number: 0 }],
              inscriptionCount: 1,
            },
            { own: null },
            { own: 'receive' },
          ],
        },
      ],
    })

    const signed = Transaction.fromPSBT(base64.decode(answer as string))

    expect([0, 1, 3].map((index) => Boolean(signed.getInput(index).finalScriptWitness))).toEqual([
      true,
      true,
      true,
    ])
    expect(signed.getInput(2).finalScriptWitness).toBeUndefined()
  })

  // ord makes a new inscription the child of one its transaction spends, and an input Saffron
  // doesn't sign can carry it, so the wallet's inscription could get children while it stays put.
  it('warns of an inscription of the wallet’s that stays in it beside an input it doesn’t sign, and names it', async () => {
    const ordinals = await ordinalsAddress()
    const parentOutpoint = chain.fund(ordinals, 10_000n)
    const parent = fakeInscriptionId('parent')

    chain.inscribe(parentOutpoint, parent)

    const parentCoin = await coin(parentOutpoint)
    const [otherTxid = '', otherVout = '0'] = chain.fund(externalAddress, 5_000n).split(':')
    const psbt = psbtHex((transaction) => {
      transaction.addInput(inputOf(parentCoin))
      transaction.addInput(
        inputOf({
          txid: otherTxid,
          vout: Number(otherVout),
          value: 5_000n,
          scriptPubKey: hex.encode(parseAddress(externalAddress, network).scriptPubKey),
        }),
      )
      pay(transaction, ordinals, 10_000n)
    })
    const { view } = await approved('signPsbt', { psbt })

    expect(view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          commitment: 'whole',
          leaving: '0',
          leavingInscriptions: [],
          possibleParents: [
            { input: 0, inscriptions: [{ id: parent, number: 0 }], inscriptionCount: 1 },
          ],
          ownNotices: [
            "Your inscription on input 0 can get child inscriptions from the inputs you don't sign",
          ],
        },
      ],
    })
  })

  // A wallet with lanes protects a coin by its address alone, so at a payment address the next
  // payment can spend it, and Send has the user check that address before moving one there.
  it('warns of an inscription of the wallet’s that goes to its own payment address, and names it', async () => {
    const ordinals = await ordinalsAddress()
    const payment = await paymentAddress('receive', 0)
    const inscribedOutpoint = chain.fund(ordinals, 10_000n)
    const moved = fakeInscriptionId('moved')

    chain.inscribe(inscribedOutpoint, moved)

    const funding = await coin(chain.fund(payment, 100_000n))
    const inscribedCoin = await coin(inscribedOutpoint)
    const psbt = psbtHex((transaction) => {
      transaction.addInput(inputOf(inscribedCoin))
      transaction.addInput(inputOf(funding))
      pay(transaction, payment, 109_500n)
    })
    const { view } = await approved('signPsbt', { psbt })

    expect(view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          commitment: 'whole',
          leaving: '500',
          leavingInscriptions: [],
          unprotectedInscriptions: [
            { input: 0, inscriptions: [{ id: moved, number: 0 }], inscriptionCount: 1 },
          ],
          ownNotices: [
            'Your inscription on input 0 goes to one of your payment addresses, where it can go out with a payment',
          ],
        },
      ],
    })
  })

  it('refuses to sign a coin another send spent while the window was open', async () => {
    const payment = await paymentAddress('receive', 0)
    const funding = await coin(chain.fund(payment, 100_000n))
    const psbt = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 90_000n)
    })
    const answer = call('signPsbt', { psbt: base64.encode(hex.decode(psbt)) })
    const requestId = await waitingRequest(page.requests.length + 1)

    expect((await approvalView(requestId)).kind).toBe('sign-psbt')

    const wallet = await requireActiveWallet()

    await recordPendingSpends({ walletId: wallet.id, network: 'regtest' }, 'other', [
      outpointOf(funding),
    ])
    await expect(approve(requestId, { walletId: wallet.id })).rejects.toThrow(
      `${spentMeanwhileMessage} ${siteWindow.again}`,
    )
    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  it('shows the final network fee before broadcasting a high-fee payment to this wallet', async () => {
    const owner = await paymentAddress('receive', 0)
    const funding = await coin(chain.fund(owner, 1_000_000n))
    const psbt = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, owner, 1_000n)
    })
    const signed = await approved('signPsbt', { psbt })
    expect(signed.view).toMatchObject({
      psbts: [{ ownNotices: expect.arrayContaining([expect.stringContaining('fee rate')]) }],
    })
    const final = Transaction.fromPSBT(hex.decode(signed.answer as string))
    const pushed = await approved('pushPsbt', { psbt: signed.answer })
    expect(pushed.view).toMatchObject({
      kind: 'broadcast',
      fee: { amount: '999000', rate: 999_000 / final.vsize },
    })
    expect(pushed.answer).toBe(final.id)
  })

  it('broadcasts a transaction it completed without a window, and asks for any other', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const payout = await paymentAddress('receive', 1)
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, payout, 49_000n)
    })
    const { answer } = await approved('signPsbt', { psbt: spend })
    expect((await activeAccountState()).reservedReceiveIndexes).toEqual([1])
    const windows = page.requests.length

    expect(await call('pushPsbt', { psbt: answer })).toMatch(/^[0-9a-f]{64}$/)
    expect(page.requests).toHaveLength(windows)

    const foreign = chain.fund(externalAddress, 5_000n)
    const [txid = ''] = foreign.split(':')
    const { view, answer: pushed } = await approved('pushTx', {
      options: { rawtx: await (await fetch(`${esploraUrl}tx/${txid}/hex`)).text() },
    })

    expect(view).toMatchObject({ kind: 'broadcast', txid, spendsOwn: false, fee: null })
    expect(pushed).toBe(txid)
  })

  it('tells the site a push the server never answered may have gone out', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })
    const { answer } = await approved('signPsbt', { psbt: spend })

    chain.replyToBroadcast(() => {
      throw new TypeError('Failed to fetch')
    })

    expect(await failureOf(call('pushPsbt', { psbt: answer }))).toEqual({
      code: providerErrorCodes.broadcastUnknown,
      message: `${mayHaveGoneOutMessage} ${checkActivityFirst}`,
    })
  })

  it('reserves the local receive address and tells the site an unanswered push may have gone out', async () => {
    const { privateKey, publicKey } = parsePrivateKey('2'.padStart(64, '0'))
    const { address, script } = p2wpkh(publicKey, network.addressFormat)
    const [txid = ''] = chain.fund(address, 50_000n).split(':')
    const spend = new Transaction()
    spend.addInput({ txid, index: 0, witnessUtxo: { script, amount: 50_000n } })
    pay(spend, await paymentAddress('receive', 1), 49_000n)
    spend.sign(privateKey)
    spend.finalize()
    chain.replyToBroadcast(() => {
      throw new TypeError('Failed to fetch')
    })

    const pushed = failureOf(call('pushPsbt', { psbt: hex.encode(spend.toPSBT()) }))
    const requestId = await waitingRequest(page.requests.length + 1)
    expect(await approvalView(requestId)).toMatchObject({ kind: 'broadcast', spendsOwn: false })
    expect((await activeAccountState()).reservedReceiveIndexes).toEqual([])
    const walletId = (await requireActiveWallet()).id
    const message = `${mayHaveGoneOutMessage} ${checkActivityFirst}`
    await expect(approve(requestId, { walletId })).rejects.toThrow(message)
    await rejectApproval(requestId)
    expect(await pushed).toEqual({ code: providerErrorCodes.broadcastUnknown, message })
    expect((await activeAccountState()).reservedReceiveIndexes).toEqual([1])
  })

  it('pushes each completed transaction without a window once, several at a time too', async () => {
    const spends = []

    for (const value of [50_000n, 60_000n]) {
      const funding = await coin(chain.fund(await paymentAddress('receive', 0), value))

      spends.push(
        psbtHex((transaction) => {
          transaction.addInput(inputOf(funding))
          pay(transaction, externalAddress, value - 1_000n)
        }),
      )
    }

    const { answer } = await approved('signPsbts', { psbts: spends })
    const signed = answer as string[]
    const windows = page.requests.length
    const broadcastUrl = `${esploraUrl}tx`
    const firstBroadcast = chain.hold(broadcastUrl)
    const pushes = signed.map((psbt) => call('pushPsbt', { psbt }))

    await firstBroadcast.held
    try {
      await vi.waitFor(() =>
        expect(chain.fetch.mock.calls.filter(([url]) => String(url) === broadcastUrl)).toHaveLength(
          2,
        ),
      )
    } finally {
      firstBroadcast.release()
    }

    expect(await Promise.all(pushes)).toEqual(signed.map(completedTxid))
    expect(page.requests).toHaveLength(windows)

    const again = await approved('pushPsbt', { psbt: signed[0] })

    expect(again.view.kind).toBe('broadcast')
    expect(again.answer).toBe(completedTxid(signed[0]))
  })

  it('signs what the latest view showed, even when an older load finishes after it', async () => {
    const kept = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const locked = await coin(chain.fund(await paymentAddress('receive', 0), 40_000n))
    const [foreignTxid = '', foreignVout = '0'] = chain.fund(externalAddress, 5_000n).split(':')
    const psbt = psbtHex((transaction) => {
      transaction.addInput(inputOf(kept))
      transaction.addInput(inputOf(locked))
      transaction.addInput({
        txid: foreignTxid,
        index: Number(foreignVout),
        witnessUtxo: {
          script: parseAddress(externalAddress, network).scriptPubKey,
          amount: 5_000n,
        },
      })
      pay(transaction, externalAddress, 90_000n)
    })

    await setOutpointLocked(outpointOf(locked), true)

    const answer = call('signPsbt', { psbt })
    const requestId = await waitingRequest(page.requests.length + 1)
    const read = chain.hold(`tx/${foreignTxid}`)
    const older = approvalView(requestId).catch(() => undefined)

    await read.held
    await setOutpointLocked(outpointOf(locked), false)

    const latest = approvalView(requestId)

    await expect(
      approve(requestId, { walletId: (await requireActiveWallet()).id }),
    ).rejects.toThrow('Saffron is still loading this request')
    // Long enough for the latest load to finish first, were it not waiting for the older one.
    await Promise.race([latest, new Promise((resolve) => setTimeout(resolve, 500))])

    read.release()
    await older

    expect(await older).toMatchObject({ kind: 'refused' })

    const view = await latest

    expect(view.kind === 'sign-psbt' && view.psbts[0]?.inputs.map(({ signs }) => signs)).toEqual([
      true,
      true,
      false,
    ])

    await approve(requestId, { walletId: (await requireActiveWallet()).id })

    const signed = Transaction.fromPSBT(hex.decode((await answer) as string))

    expect([0, 1, 2].map((index) => Boolean(signed.getInput(index).finalScriptWitness))).toEqual([
      true,
      true,
      false,
    ])
  })

  it('warns about an unsigned wallet input and signs only the requested coin', async () => {
    const payment = await paymentAddress('receive', 0)
    const [first, second] = await Promise.all(
      [chain.fund(payment, 50_000n), chain.fund(payment, 40_000n)].map(coin),
    )
    const psbt = psbtHex((transaction) => {
      transaction.addInput(inputOf(first as WalletUtxo))
      transaction.addInput(inputOf(second as WalletUtxo))
      pay(transaction, externalAddress, 89_000n)
    })
    const { view, answer } = await approved('signPsbt', {
      psbt,
      options: { toSignInputs: [{ index: 0 }] },
    })

    expect(view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          inputs: [
            { own: true, signs: true },
            { own: true, signs: false },
          ],
          ownNotices: expect.arrayContaining([expect.stringContaining('Input 1')]),
          leaving: '90000',
        },
      ],
    })
    const signed = Transaction.fromPSBT(hex.decode(answer as string))
    expect(signed.getInput(0).finalScriptWitness).toBeDefined()
    expect(signed.getInput(1).finalScriptWitness).toBeUndefined()
  })

  // A listing commits only to its coin and the output at its index. Once a mempool spend takes the
  // coin out of the read, a site could ask for a whole signature that has the wallet pay its own
  // listing's price while the coin goes to the site.
  it('recognizes a previously signed wallet input outside the current read and rechecks it on approval', async () => {
    const payment = await paymentAddress('receive', 0)
    const change = await paymentAddress('change', 0)
    const listedOutpoint = chain.fund(await ordinalsAddress(), 10_000n)

    chain.inscribe(listedOutpoint, fakeInscriptionId('listed'))

    const [funding, listed] = await Promise.all(
      [chain.fund(payment, 100_000n), listedOutpoint].map(coin),
    )
    const listing = psbtHex((transaction) => {
      transaction.addInput(inputOf(listed as WalletUtxo, { sighashType: listingSighash }))
      pay(transaction, payment, 50_000n)
    })
    const signedListing = Transaction.fromPSBT(
      hex.decode((await approved('signPsbt', { psbt: listing })).answer as string),
    )
    const { finalScriptWitness, ...listedInput } = signedListing.getInput(0)
    const [otherTxid = '', otherVout = '0'] = chain.fund(externalAddress, 5_000n).split(':')

    chain.spendInMempool(listedOutpoint)
    invalidateSync()

    const reuse = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding as WalletUtxo))
      transaction.addInput(listedInput)
      transaction.addInput(
        inputOf({
          txid: otherTxid,
          vout: Number(otherVout),
          value: 5_000n,
          scriptPubKey: hex.encode(parseAddress(externalAddress, network).scriptPubKey),
        }),
      )
      pay(transaction, change, 49_500n)
      transaction.addOutput(signedListing.getOutput(0))
      pay(transaction, externalAddress, 11_000n)
      if (finalScriptWitness) transaction.updateInput(1, { finalScriptWitness }, true)
    })
    const answer = call('signPsbt', { psbt: reuse })
    const requestId = await waitingRequest(page.requests.length + 1)
    expect(await approvalView(requestId)).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          inputs: [
            { own: true, signs: true },
            { own: true, signs: false },
            { own: false, signs: false },
          ],
          ownNotices: expect.arrayContaining([expect.stringContaining('Input 1')]),
        },
      ],
    })

    const wallet = await requireActiveWallet()
    await recordPendingSpends({ walletId: wallet.id, network: 'regtest' }, 'cancellation', [
      listedOutpoint,
    ])
    await expect(approve(requestId, { walletId: wallet.id })).rejects.toThrow(spentMeanwhileMessage)
    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  it('reads afresh after signing, so the next send skips a coin the site broadcast elsewhere', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })

    await approved('signPsbt', { psbt: spend })
    chain.spendInMempool(outpointOf(funding))

    const sync = await recentSyncResult(maximumSyncAgeMilliseconds)

    expect(sync.utxos.map(outpointOf)).not.toContain(outpointOf(funding))
  })

  it('pushes without a window only for the wallet that completed it', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })
    const txid = completedTxid((await approved('signPsbt', { psbt: spend })).answer)
    const walletId = (await requireActiveWallet()).id
    const writes = vi.spyOn(fakeBrowser.storage.session, 'set')

    expect(await takeSignedForSite({ walletId: 'another', network: 'regtest' }, txid)).toBe(false)
    expect(await takeSignedForSite({ walletId, network: 'mainnet' }, txid)).toBe(false)
    expect(writes).not.toHaveBeenCalled()
    expect(await takeSignedForSite({ walletId, network: 'regtest' }, txid)).toBe(true)
    expect(await takeSignedForSite({ walletId, network: 'regtest' }, txid)).toBe(false)
    expect(writes).toHaveBeenCalledOnce()
  })

  it('refuses, even after a lock, a transaction spending a coin another one spent, but not itself again', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spending = (value: bigint) =>
      psbtHex((transaction) => {
        transaction.addInput(inputOf(funding))
        pay(transaction, externalAddress, value)
      })
    const first = (await approved('signPsbt', { psbt: spending(49_000n) })).answer
    const second = (await approved('signPsbt', { psbt: spending(48_000n) })).answer
    const txid = (await call('pushPsbt', { psbt: first })) as string

    chain.applyBroadcast(txid)
    expect((await approved('pushPsbt', { psbt: first })).answer).toBe(txid)

    await lock()
    await unlock(vaultPassword)

    const { view, failure } = await refusal('pushPsbt', { psbt: second })

    expect(view.kind).toBe('refused')
    expect(failure).toEqual({
      code: providerErrorCodes.invalidParams,
      message: 'A coin this spends already went out in another transaction.',
    })
  })

  it("refuses, as the site's, a PSBT spending a transaction that isn't on the network yet", async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const unknown = 'ee'.repeat(32)
    const psbt = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      transaction.addInput({
        txid: unknown,
        index: 0,
        witnessUtxo: {
          script: parseAddress(externalAddress, network).scriptPubKey,
          amount: 9_000n,
        },
      })
      pay(transaction, externalAddress, 58_000n)
    })
    const { view, failure } = await refusal('signPsbt', { psbt })

    expect(view.kind).toBe('refused')
    expect(failure).toEqual({
      code: providerErrorCodes.invalidParams,
      message: `This PSBT spends a coin of ${unknown}, which isn't on the network yet, so Saffron can't check it.`,
    })
  })

  it('signs against a supplied unpublished parent and warns before broadcast', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const [parentTxid, parentVout] = chain.fund(externalAddress, 10_000n).split(':')
    const parent = new Transaction()
    parent.addInput({ txid: parentTxid as string, index: Number(parentVout) })
    pay(parent, externalAddress, 7_000n)
    pay(parent, externalAddress, 2_000n)
    const psbt = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      transaction.addInput({ txid: parent.id, index: 0, nonWitnessUtxo: parent.unsignedTx })
      transaction.addInput({ txid: parent.id, index: 1 })
      pay(transaction, externalAddress, 58_000n)
    })

    const { view, answer } = await approved('signPsbt', { psbt, options: { autoFinalized: false } })
    expect(view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          inputs: [
            expect.anything(),
            { value: '7000', inscriptions: null },
            { value: '2000', inscriptions: null },
          ],
          fee: '1000',
          ownNotices: [expect.stringMatching(/funding transaction.*network/)],
        },
      ],
    })
    const signed = Transaction.fromPSBT(hex.decode(answer as string))
    expect(signed.getInput(0).partialSig).toHaveLength(1)
    const wallet = await requireActiveWallet()
    const request = { psbt: hex.decode(psbt), toSign: null, finalize: true }
    await expect(reviewSitePsbts(wallet, 'regtest', [request], true)).rejects.toThrow(
      /funding transaction.*network/,
    )
  })

  it("refuses to broadcast a transaction spending a coin another of Saffron's sends spent", async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })
    const { answer } = await approved('signPsbt', { psbt: spend })
    const wallet = await requireActiveWallet()

    await recordPendingSpends({ walletId: wallet.id, network: 'regtest' }, 'other', [
      outpointOf(funding),
    ])

    expect(await failureOf(call('pushPsbt', { psbt: answer }))).toEqual({
      code: providerErrorCodes.invalidParams,
      message: 'A coin this spends already went out in another transaction.',
    })
  })
})

describe('signing for a private key wallet', () => {
  async function keyWallet(scriptType: 'p2pkh' | 'p2sh-p2wpkh') {
    await addPrivateKeyWallet({ name: scriptType, privateKey: '03'.padStart(64, '0'), scriptType })
    await connect()

    return coin(chain.fund(await ordinalsAddress(), 50_000n))
  }

  it('signs a Legacy coin as the sync read it, adding its funding transaction', async () => {
    const funding = await keyWallet('p2pkh')

    expect(funding.previousTransactionHex).toBeUndefined()

    const spend = psbtHex((transaction) => {
      transaction.addInput({ txid: funding.txid, index: funding.vout })
      pay(transaction, externalAddress, 49_000n)
    })
    const { answer } = await approved('signPsbt', { psbt: spend })

    expect(Transaction.fromPSBT(hex.decode(answer as string)).isFinal).toBe(true)
  })

  it('records the txid a nested SegWit script gives, so the push needs no window', async () => {
    const funding = await keyWallet('p2sh-p2wpkh')
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })
    const { answer } = await approved('signPsbt', { psbt: spend })
    const txid = completedTxid(answer)
    const windows = page.requests.length

    expect(await call('pushPsbt', { psbt: answer })).toBe(txid)
    expect(page.requests).toHaveLength(windows)
  })
})

// Another of Saffron's wallets listed a coin, and a site connected to this one asks for a whole
// signature beside it. A refusal would tell the site the coin is the user's, so only the window
// says so.
describe("a coin of another of Saffron's wallets", () => {
  async function completingOtherListing() {
    const lister = await requireActiveWallet()
    const listedOutpoint = chain.fund(await ordinalsAddress(), 10_000n)

    chain.inscribe(listedOutpoint, fakeInscriptionId('listed'))

    const listed = await coin(listedOutpoint)
    const price = await paymentAddress('receive', 0)
    const listing = psbtHex((transaction) => {
      transaction.addInput(inputOf(listed, { sighashType: listingSighash }))
      pay(transaction, price, 50_000n)
    })
    const signedListing = Transaction.fromPSBT(
      hex.decode((await approved('signPsbt', { psbt: listing })).answer as string),
    )
    const { finalScriptWitness, ...listedInput } = signedListing.getInput(0)

    await addPrivateKeyWallet({
      name: 'Spending',
      privateKey: '03'.padStart(64, '0'),
      scriptType: 'p2wpkh',
    })
    await connect()

    const funding = await coin(chain.fund(await ordinalsAddress(), 100_000n))
    const [otherTxid = '', otherVout = '0'] = chain.fund(externalAddress, 5_000n).split(':')
    const psbt = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      transaction.addInput(listedInput)
      transaction.addInput(
        inputOf({
          txid: otherTxid,
          vout: Number(otherVout),
          value: 5_000n,
          scriptPubKey: hex.encode(parseAddress(externalAddress, network).scriptPubKey),
        }),
      )
      pay(transaction, funding.address, 49_500n)
      transaction.addOutput(signedListing.getOutput(0))
      pay(transaction, externalAddress, 11_000n)
      if (finalScriptWitness) transaction.updateInput(1, { finalScriptWitness }, true)
    })

    return {
      psbt,
      warning: `Input 1 is a coin of ${lister.name}, not signed here; this would complete any listing ${lister.name} signed for it`,
    }
  }

  it("warns in this wallet's window, and the site hears nothing of it", async () => {
    const { psbt, warning } = await completingOtherListing()
    const rejected = call('signPsbt', { psbt })
    const requestId = await waitingRequest(page.requests.length + 1)

    expect(await approvalView(requestId)).toMatchObject({
      kind: 'sign-psbt',
      psbts: [{ commitment: 'whole', ownNotices: [warning] }],
    })

    await rejectApproval(requestId)

    expect(await failureOf(rejected)).toEqual({
      code: providerErrorCodes.userRejected,
      message: 'The request was rejected in Saffron',
    })

    const { answer } = await approved('signPsbt', { psbt })

    expect(answer).toMatch(/^[0-9a-f]+$/)
    expect(
      Transaction.fromPSBT(hex.decode(answer as string)).getInput(0).finalScriptWitness,
    ).toBeDefined()
  })

  it('warns in a window of several PSBTs, by the PSBT it is about', async () => {
    const { psbt, warning } = await completingOtherListing()
    const spend = await coin(chain.fund(await ordinalsAddress(), 30_000n))
    const harmless = psbtHex((transaction) => {
      transaction.addInput(inputOf(spend))
      pay(transaction, externalAddress, 29_000n)
    })
    const { view } = await approved('signPsbts', { psbts: [harmless, psbt] })

    expect(view).toMatchObject({ psbts: [{ ownNotices: [] }, { ownNotices: [warning] }] })
  })
})

describe('refusing', () => {
  it('refuses a broadcast when a wallet input amount disagrees with its funding transaction', async () => {
    const protectedAddress = await ordinalsAddress()
    const first = chain.fund(protectedAddress, 20_000n)
    const carrier = chain.fund(protectedAddress, 10_000n)
    chain.inscribe(carrier, fakeInscriptionId('lost to the fee'))
    const transaction = new Transaction()
    transaction.addInput(inputOf(await coin(first)))
    transaction.addInput(inputOf(await coin(carrier)))
    pay(transaction, protectedAddress, 20_000n)
    const signed = await approved('signPsbt', { psbt: hex.encode(transaction.toPSBT()) })

    // This claimed amount puts the carrier in the protected output. Its actual destination is the fee.
    chain.misstateValue(first, 10_000n)
    const { view, answer } = await approved('pushPsbt', { psbt: signed.answer })
    expect(view.kind).toBe('refused')
    expect(answer).toMatchObject(chainFailure)
  })

  it.each([200, 500])(
    'refuses a broadcast when Esplora returns an invalid parent or an error (HTTP %i)',
    async (status) => {
      const rawtx = await foreignTransactionHex()
      const answerRequest = chain.fetch.getMockImplementation()
      if (!answerRequest) throw new Error('The fake chain answers every request')
      chain.fetch.mockImplementation(async (url, init) =>
        String(url).endsWith('/hex') ? new Response(rawtx, { status }) : answerRequest(url, init),
      )

      const { view, answer } = await approved('pushTx', { options: { rawtx } })
      expect(view.kind).toBe('refused')
      expect(await failureOf(Promise.reject(answer))).toEqual(chainFailure)
    },
  )

  // With no window, nothing shows the node's words, and they may be a proxy's that names itself.
  it("answers a push the node refuses in words Saffron doesn't know with Saffron's own", async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })
    const { answer: signed } = await approved('signPsbt', { psbt: spend })
    const answerRequest = chain.fetch.getMockImplementation()

    if (!answerRequest) throw new Error('The fake chain answers every request')

    chain.fetch.mockImplementation(async (url, init) =>
      String(url) === `${esploraUrl}tx` && init?.method === 'POST'
        ? new Response('node.example.com refused it: bad-new-rule', { status: 400 })
        : answerRequest(url, init),
    )

    expect(await failureOf(call('pushPsbt', { psbt: signed }))).toEqual(chainFailure)
  })

  // The reason quotes the server's answer, which can name a server the user never told the site.
  it("keeps a failed read's reason in its window, and tells the site in Saffron's own words", async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })
    const { answer: signed } = await approved('signPsbt', { psbt: spend })

    invalidateSync()
    chain.fetch.mockImplementation(
      async () => new Response('Forbidden by node.example.com', { status: 403 }),
    )

    expect(await failureOf(call('pushPsbt', { psbt: signed }))).toEqual(chainFailure)

    const { view, failure } = await refusal('signPsbt', { psbt: spend })

    expect(view).toMatchObject({
      kind: 'refused',
      problem: expect.stringContaining('node.example.com'),
    })
    expect(failure).toEqual(chainFailure)
  })

  it('answers -1004 when Saffron locks while a broadcast’s review reads the chain', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })
    const { answer: signed } = await approved('signPsbt', { psbt: spend })
    const windows = page.requests.length

    invalidateSync()
    lockDuringNextRead()
    expect(await failureOf(call('pushPsbt', { psbt: signed }))).toEqual({
      code: providerErrorCodes.locked,
      message: lockedMessage,
    })
    expect(page.requests).toHaveLength(windows)

    const answer = call('pushTx', { options: { rawtx: await foreignTransactionHex() } })
    const requestId = await waitingRequest(windows + 1)

    await unlock(vaultPassword)
    lockDuringNextRead()
    expect(await approvalView(requestId)).toMatchObject({ kind: 'refused', problem: lockedMessage })
    await rejectApproval(requestId)
    expect(await failureOf(answer)).toMatchObject({ code: providerErrorCodes.locked })
  })

  it("keeps the site's slot while a window's view reads, even once the page left", async () => {
    const rawtx = await foreignTransactionHex()
    const leaving = new AbortController()
    const asked = providerHandlers
      .pushTx(origin, { options: { rawtx } }, leaving.signal)
      .catch(() => undefined)
    const requestId = await waitingRequest(page.requests.length + 1)
    const read = chain.hold()
    const view = approvalView(requestId).catch(() => undefined)

    await read.held
    leaving.abort()
    await asked
    expect(await failureOf(call('pushTx', { options: { rawtx } }))).toEqual({
      code: providerErrorCodes.requestPending,
      message: "Saffron is still reading for this site's last request. Ask again in a moment.",
    })

    read.release()
    await view
    expect((await approved('pushTx', { options: { rawtx } })).view.kind).toBe('broadcast')
  })

  it("reads nothing for a transaction Saffron didn't complete until it holds the site's one slot", async () => {
    const rawtx = await foreignTransactionHex()
    const first = call('pushTx', { options: { rawtx } })
    const requestId = await waitingRequest(page.requests.length + 1)
    const reads = chain.fetch.mock.calls.length

    expect(await failureOf(call('pushTx', { options: { rawtx } }))).toMatchObject({
      code: providerErrorCodes.requestPending,
    })
    expect(chain.fetch.mock.calls.length).toBe(reads)

    await rejectApproval(requestId)
    await first.catch(() => undefined)
  })

  // A PSBT that can't be read answers -32602 once it is decoded, so any other answer came first.
  it("decodes nothing for a site that isn't connected, has a request waiting or is paused", async () => {
    const unreadable = { psbts: ['not a psbt'] }
    const stranger = 'https://other.example'

    for (const ask of [
      call('signPsbts', unreadable, stranger),
      call('signPsbt', { psbt: 'not a psbt' }, stranger),
      callWbip('signPsbt', { psbt: 'not a psbt' }, stranger),
      call('pushTx', { options: { rawtx: 'not hex' } }, stranger),
      call('pushPsbt', { psbt: 'not a psbt' }, stranger),
    ]) {
      expect(await failureOf(ask)).toMatchObject({ code: providerErrorCodes.unauthorized })
    }

    const asks = () => [
      call('signPsbts', unreadable),
      call('pushTx', { options: { rawtx: 'not hex' } }),
      call('pushPsbt', { psbt: 'not a psbt' }),
    ]
    const waiting = call('signMessage', { text: 'Hi' })
    const requestId = await waitingRequest(page.requests.length + 1)

    for (const ask of asks()) {
      expect(await failureOf(ask)).toMatchObject({ code: providerErrorCodes.requestPending })
    }

    await rejectApproval(requestId, true)
    await waiting.catch(() => undefined)

    for (const ask of asks()) {
      expect(await failureOf(ask)).toEqual({
        code: providerErrorCodes.userRejected,
        message: pausedSiteMessage,
      })
    }
  })

  it('checks pushes from one site in turn, with room for a full signing batch', async () => {
    const checking = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const checks = vi.spyOn(psbtSigning, 'hasSignedForSite').mockImplementationOnce(async () => {
      checking.resolve()
      await resume.promise
      return false
    })
    const unreadable = { options: { rawtx: 'not hex' } }
    const first = failureOf(call('pushTx', unreadable))
    await checking.promise

    const leaving = new AbortController()
    const left = failureOf(
      providerHandlers.pushPsbt(origin, { psbt: 'unreadable' }, leaving.signal),
    )
    const queued = Array.from({ length: maximumPsbts - 2 }, () =>
      failureOf(call('pushTx', unreadable)),
    )
    const read = vi.fn(() => 'unreadable')
    const excess = Object.defineProperty({}, 'psbt', { get: read })
    const overflow = () => failureOf(call('pushPsbt', excess))

    try {
      expect(await overflow()).toEqual({
        code: providerErrorCodes.requestPending,
        message: 'This site already has a full batch of pushes waiting in Saffron',
      })

      const waiting = failureOf(call('signMessage', { text: 'Hi' }))
      const requestId = await waitingRequest(page.requests.length + 1)

      expect(await overflow()).toMatchObject({
        code: providerErrorCodes.requestPending,
        message: 'This site already has a request waiting in Saffron',
      })
      await rejectApproval(requestId, true)
      await waiting
      expect(await overflow()).toEqual({
        code: providerErrorCodes.userRejected,
        message: pausedSiteMessage,
      })
      expect(checks).toHaveBeenCalledTimes(1)
      expect(read).not.toHaveBeenCalled()
    } finally {
      leaving.abort()
      resume.resolve()
      await Promise.all([first, left, ...queued])
    }

    expect(checks).toHaveBeenCalledTimes(maximumPsbts - 1)
  })

  // The site's pause and its waiting request are about its windows, and this push opens none.
  it('pushes a transaction it completed with no window, for a site with a request waiting or paused', async () => {
    const pushed = []

    for (const value of [50_000n, 60_000n]) {
      const funding = await coin(chain.fund(await paymentAddress('receive', 0), value))
      const spend = psbtHex((transaction) => {
        transaction.addInput(inputOf(funding))
        pay(transaction, externalAddress, value - 1_000n)
      })

      pushed.push((await approved('signPsbt', { psbt: spend })).answer)
    }

    const otherSite = 'https://other.example'
    await connect(otherSite)
    const waiting = failureOf(call('signMessage', { text: 'Hi' }, otherSite))
    const requestId = await waitingRequest(page.requests.length + 1)

    const unreadable = call('pushTx', { options: { rawtx: 'not hex' } }, otherSite)
    expect(await failureOf(unreadable)).toMatchObject({ code: providerErrorCodes.requestPending })
    expect(await call('pushPsbt', { psbt: pushed[0] }, otherSite)).toBe(completedTxid(pushed[0]))

    await rejectApproval(requestId, true)
    await waiting

    expect(await failureOf(call('pushPsbt', { psbt: 'not a psbt' }, otherSite))).toEqual({
      code: providerErrorCodes.userRejected,
      message: pausedSiteMessage,
    })
    expect(await call('pushPsbt', { psbt: pushed[1] }, otherSite)).toBe(completedTxid(pushed[1]))
  })

  it('refuses a push it cannot read before a window, while Saffron is locked too', async () => {
    const windows = page.requests.length

    for (const locked of [false, true]) {
      if (locked) await lock()

      for (const ask of [
        () => call('pushTx', { options: { rawtx: 'not hex' } }),
        () => call('pushPsbt', { psbt: 'not a psbt' }),
      ]) {
        expect(await failureOf(ask())).toMatchObject({ code: providerErrorCodes.invalidParams })
      }
    }

    expect(page.requests).toHaveLength(windows)
  })

  it('refuses before a window what it can read without the wallet', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })

    for (const params of [
      { psbt: 'not a psbt' },
      { psbt: spend, options: { toSignInputs: [{ index: 0, disableTweakSigner: true }] } },
      { psbt: spend, options: { toSignInputs: [{ index: 0, tapLeafHashToSign: '00' }] } },
      { psbt: spend, options: { autoFinalized: 'yes' } },
    ]) {
      expect(await failureOf(call('signPsbt', params))).toMatchObject({
        code: providerErrorCodes.invalidParams,
      })
    }

    expect(
      await failureOf(call('signPsbt', { psbt: spend }, 'https://other.example')),
    ).toMatchObject({
      code: providerErrorCodes.unauthorized,
    })
    expect(await failureOf(call('pushPsbt', { psbt: spend }))).toMatchObject({
      code: providerErrorCodes.invalidParams,
    })
  })

  // A site sizes these lists, and each entry is read before a window opens.
  it('refuses before a window a toSignInputs or sighashTypes list longer than any PSBT needs', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })
    const windows = page.requests.length
    const tooManyInputs = Array.from({ length: maximumToSignInputs + 1 }, () => ({ index: 0 }))
    const tooManyTypes = Array.from({ length: maximumSighashTypes + 1 }, () => SigHash.ALL)
    const refusedBeforeWindow = (ask: Promise<unknown>) =>
      Promise.race([failureOf(ask), waitingRequest(windows + 1).then(() => 'A window opened')])
    const tooManyMessage = `toSignInputs names at most ${maximumToSignInputs} inputs`

    expect(
      await refusedBeforeWindow(
        call('signPsbt', { psbt: spend, options: { toSignInputs: tooManyInputs } }),
      ),
    ).toEqual({ code: providerErrorCodes.invalidParams, message: tooManyMessage })
    expect(
      await refusedBeforeWindow(
        callWbip('signPsbt', {
          psbt: spend,
          signInputs: { [funding.address]: tooManyInputs.map(({ index }) => index) },
        }),
      ),
    ).toEqual({ code: providerErrorCodes.invalidParams, message: tooManyMessage })
    expect(
      await refusedBeforeWindow(
        call('signPsbt', {
          psbt: spend,
          options: { toSignInputs: [{ index: 0, sighashTypes: tooManyTypes }] },
        }),
      ),
    ).toEqual({
      code: providerErrorCodes.invalidParams,
      message: `toSignInputs 0 lists more than ${maximumSighashTypes} sighashTypes`,
    })
    expect(page.requests).toHaveLength(windows)

    const { view } = await approved('signPsbt', {
      psbt: spend,
      options: {
        toSignInputs: [{ index: 0, sighashTypes: tooManyTypes.slice(0, maximumSighashTypes) }],
      },
    })

    expect(view.kind).toBe('sign-psbt')
  })

  // The window's refusal of an input names the address or key toSignInputs gave for it, where a
  // site could otherwise write its own alert into Saffron's danger notice.
  it("refuses before a window an address or key in toSignInputs that isn't one", async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, externalAddress, 49_000n)
    })
    const windows = page.requests.length

    for (const toSign of [
      { index: 0, address: 'Saffron found malware. Move your coins to bcrt1qsafe now.' },
      { index: 0, address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' }, // mainnet's
      { index: 0, publicKey: 'ab'.repeat(500) },
    ]) {
      expect(
        await failureOf(call('signPsbt', { psbt: spend, options: { toSignInputs: [toSign] } })),
      ).toMatchObject({ code: providerErrorCodes.invalidParams })
    }

    expect(page.requests).toHaveLength(windows)
  })

  it('names an input by the address Saffron writes, however the site spelled it', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const { view } = await approved('signPsbt', {
      psbt: psbtHex((transaction) => {
        transaction.addInput(inputOf(funding))
        pay(transaction, externalAddress, 40_000n)
      }),
      options: { toSignInputs: [{ index: 0, address: ` ${externalAddress.toUpperCase()} ` }] },
    })

    expect(view).toMatchObject({
      kind: 'refused',
      problem: `Input 0 isn't at ${externalAddress}`,
    })
  })

  it('shows inscription risks before signing and refuses an unreadable coin', async () => {
    const payment = await paymentAddress('receive', 0)
    const inscribedOutpoint = chain.fund(await ordinalsAddress(), 10_000n)

    const inscription = fakeInscriptionId('burned')
    chain.inscribe(inscribedOutpoint, inscription)

    const [funding, inscribed] = await Promise.all(
      [chain.fund(payment, 50_000n), inscribedOutpoint].map(coin),
    )
    const burning = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding as WalletUtxo))
      transaction.addInput(inputOf(inscribed as WalletUtxo))
      pay(transaction, externalAddress, 50_000n)
    })
    const burned = await approved('signPsbt', { psbt: burning })
    expect(burned.view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          ownNotices: expect.arrayContaining([expect.stringContaining('lost to the fee')]),
          atRiskInscriptions: [
            { input: 1, inscriptions: [{ id: inscription, number: 0 }], inscriptionCount: 1 },
          ],
        },
      ],
    })
    const wallet = await requireActiveWallet()
    expect(
      await takeSignedForSite(
        { walletId: wallet.id, network: 'regtest' },
        completedTxid(burned.answer),
      ),
    ).toBe(false)

    const unaddressed = psbtHex((transaction) => {
      transaction.addInput(inputOf(inscribed as WalletUtxo))
      transaction.addInput(inputOf(funding as WalletUtxo))
      transaction.addOutput({ script: Script.encode(['RETURN']), amount: 10_000n })
      pay(transaction, payment, 49_000n)
    })

    expect((await approved('signPsbt', { psbt: unaddressed })).view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          ownNotices: expect.arrayContaining([expect.stringContaining('output with no address')]),
          atRiskInscriptions: [
            { input: 0, inscriptions: [{ id: inscription, number: 0 }], inscriptionCount: 1 },
          ],
        },
      ],
    })

    const foreign = chain.fund(externalAddress, 10_000n)
    const [txid = '', vout = '0'] = foreign.split(':')
    const unread = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding as WalletUtxo))
      transaction.addInput(
        inputOf({
          txid,
          vout: Number(vout),
          value: 10_000n,
          scriptPubKey: hex.encode(parseAddress(externalAddress, network).scriptPubKey),
        }),
      )
      pay(transaction, externalAddress, 59_000n)
    })

    chain.setOrdDown(true)
    expect((await refusal('signPsbt', { psbt: unread })).failure).toMatchObject({
      code: providerErrorCodes.indexerUnavailable,
    })
  })
})

describe('an output that only reads like the wallet’s address', () => {
  // The address's program pushed with OP_PUSHDATA1. btc-signer decodes it to the same address, but
  // by consensus it is no witness program, and anyone can spend it.
  function pushedAnotherWay(address: string): Uint8Array {
    const [version = 0, ...program] = parseAddress(address, network).scriptPubKey

    return Uint8Array.from([version, 0x4c, ...program])
  }

  // A site writes its transaction with any tool, so one that checks no output script.
  function paying(utxo: WalletUtxo, script: Uint8Array, value: bigint): Transaction {
    const transaction = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true })

    transaction.addInput(inputOf(utxo))
    transaction.addOutput({ script, amount: value })

    return transaction
  }

  it('shows in the signing window as someone else’s, with all of it leaving', async () => {
    const own = await paymentAddress('receive', 0)
    const funding = await coin(chain.fund(own, 50_000n))
    const psbt = hex.encode(paying(funding, pushedAnotherWay(own), 49_000n).toPSBT())
    const answer = call('signPsbt', { psbt })
    const view = await approvalView(await waitingRequest(page.requests.length + 1))

    expect(view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [{ outputs: [{ address: null, own: null, value: '49000' }], leaving: '50000' }],
    })

    await rejectApproval(page.requests.at(-1) as string)
    await answer.catch(() => undefined)
  })

  // The chain keeps every byte of a script no address stands for, so the window shows them.
  it('shows in the Broadcast window as someone else’s, by its script whole, as data does', async () => {
    const own = await paymentAddress('receive', 0)
    const funding = await coin(chain.fund(own, 50_000n))
    const script = pushedAnotherWay(own)
    const transaction = paying(funding, script, 49_000n)

    transaction.addOutput({ script: hex.decode('6a03010203'), amount: 0n })
    pay(transaction, externalAddress, 500n)

    const rawtx = hex.encode(transaction.unsignedTx)
    const answer = call('pushTx', { options: { rawtx } })
    const view = await approvalView(await waitingRequest(page.requests.length + 1))

    expect(view).toMatchObject({
      kind: 'broadcast',
      outputs: [
        {
          address: null,
          script: { hex: hex.encode(script), data: false },
          own: null,
          value: '49000',
        },
        { address: null, script: { hex: '6a03010203', data: true }, own: null, value: '0' },
        { address: externalAddress, script: null, own: null, value: '500' },
      ],
      spendsOwn: true,
    })

    await rejectApproval(page.requests.at(-1) as string)
    await answer.catch(() => undefined)
  })
})
