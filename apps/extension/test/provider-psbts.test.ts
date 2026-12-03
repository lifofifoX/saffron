import {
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
  sameCoinMessage,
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

// The next read of the chain, or of a URL the test names, waits until the test lets it go on.
function holdNextRead(matching: (url: string) => boolean = () => true) {
  const answerRequest = chain.fetch.getMockImplementation()

  if (!answerRequest) throw new Error('The fake chain answers every request')

  const reached = Promise.withResolvers<void>()
  const finished = Promise.withResolvers<void>()

  chain.fetch.mockImplementation(async (url, init) => {
    if (!matching(String(url))) return answerRequest(url, init)

    chain.fetch.mockImplementation(answerRequest)
    reached.resolve()
    await finished.promise

    return answerRequest(url, init)
  })

  return { reached: reached.promise, finish: () => finished.resolve() }
}

function completedTxid(psbt: unknown): string {
  return Transaction.fromRaw(Transaction.fromPSBT(hex.decode(psbt as string)).extract()).id
}

async function foreignTransactionHex(): Promise<string> {
  const [txid = ''] = chain.fund(externalAddress, 5_000n).split(':')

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
    expect(account.reservedReceiveIndex).toBe(0)
    expect(account.listings).toEqual([
      expect.objectContaining({ outpoint, address: price, value: '50000' }),
    ])

    const again = await approved('signPsbt', { psbt: listing, options: { autoFinalized: false } })

    expect(again.view).toMatchObject({ psbts: [{ earlierListings: [{ price: '50000' }] }] })
    expect(
      Transaction.fromPSBT(hex.decode(again.answer as string)).getInput(0).tapKeySig,
    ).toBeDefined()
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

  it('keeps the read it has, since a listing goes out only once someone buys it', async () => {
    const outpoint = chain.fund(await ordinalsAddress(), 10_000n)

    chain.inscribe(outpoint, fakeInscriptionId('listed'))

    const inscribed = await coin(outpoint)
    const listing = psbtHex((transaction) => {
      transaction.addInput(inputOf(inscribed, { sighashType: listingSighash }))
      pay(transaction, externalAddress, 50_000n)
    })

    await approved('signPsbt', { psbt: listing })

    const reads = chain.fetch.mock.calls.length

    await recentSyncResult(maximumSyncAgeMilliseconds)

    expect(chain.fetch.mock.calls.length).toBe(reads)
  })

  // Each PSBT of a batch is reviewed alone, against the listings signed before it, so a second
  // listing of a coin in the same batch would show no warning of the first.
  it('refuses a batch that lists one coin twice', async () => {
    const outpoint = chain.fund(await ordinalsAddress(), 10_000n)

    chain.inscribe(outpoint, fakeInscriptionId('listed'))

    const inscribed = await coin(outpoint)
    const listingFor = (price: bigint) =>
      psbtHex((transaction) => {
        transaction.addInput(inputOf(inscribed, { sighashType: listingSighash }))
        pay(transaction, externalAddress, price)
      })
    const { view, answer } = await approved('signPsbts', {
      psbts: [listingFor(50_000n), listingFor(600n)],
    })

    expect(view).toMatchObject({ kind: 'refused', problem: sameCoinMessage })
    expect(await failureOf(Promise.reject(answer))).toEqual({
      code: providerErrorCodes.invalidParams,
      message: sameCoinMessage,
    })
    expect((await activeAccountState()).listings).toEqual([])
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

  it('broadcasts a transaction it completed without a window, and asks for any other', async () => {
    const funding = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const payout = await paymentAddress('receive', 1)
    const spend = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding))
      pay(transaction, payout, 49_000n)
    })
    const { answer } = await approved('signPsbt', { psbt: spend })
    expect((await activeAccountState()).reservedReceiveIndex).toBe(1)
    const windows = page.requests.length

    expect(await call('pushPsbt', { psbt: answer })).toMatch(/^[0-9a-f]{64}$/)
    expect(page.requests).toHaveLength(windows)

    const foreign = chain.fund(externalAddress, 5_000n)
    const [txid = ''] = foreign.split(':')
    const { view, answer: pushed } = await approved('pushTx', {
      options: { rawtx: await (await fetch(`${esploraUrl}tx/${txid}/hex`)).text() },
    })

    expect(view).toMatchObject({ kind: 'broadcast', txid, spendsOwn: false })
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
    expect((await activeAccountState()).reservedReceiveIndex).toBe(-1)
    const walletId = (await requireActiveWallet()).id
    const message = `${mayHaveGoneOutMessage} ${checkActivityFirst}`
    await expect(approve(requestId, { walletId })).rejects.toThrow(message)
    await rejectApproval(requestId)
    expect(await pushed).toEqual({ code: providerErrorCodes.broadcastUnknown, message })
    expect((await activeAccountState()).reservedReceiveIndex).toBe(1)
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
    const firstBroadcast = holdNextRead((url) => url === broadcastUrl)
    const pushes = signed.map((psbt) => call('pushPsbt', { psbt }))

    await firstBroadcast.reached
    try {
      await vi.waitFor(() =>
        expect(chain.fetch.mock.calls.filter(([url]) => String(url) === broadcastUrl)).toHaveLength(
          2,
        ),
      )
    } finally {
      firstBroadcast.finish()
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
    const read = holdNextRead((url) => url.endsWith(`tx/${foreignTxid}`))
    const older = approvalView(requestId).catch(() => undefined)

    await read.reached
    await setOutpointLocked(outpointOf(locked), false)

    const latest = approvalView(requestId)

    await expect(
      approve(requestId, { walletId: (await requireActiveWallet()).id }),
    ).rejects.toThrow('Saffron is still loading this request')
    // Long enough for the latest load to finish first, were it not waiting for the older one.
    await Promise.race([latest, new Promise((resolve) => setTimeout(resolve, 500))])

    read.finish()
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

  it('refuses a coin of the read that toSignInputs leaves out', async () => {
    const payment = await paymentAddress('receive', 0)
    const [first, second] = await Promise.all(
      [chain.fund(payment, 50_000n), chain.fund(payment, 40_000n)].map(coin),
    )
    const psbt = psbtHex((transaction) => {
      transaction.addInput(inputOf(first as WalletUtxo))
      transaction.addInput(inputOf(second as WalletUtxo))
      pay(transaction, externalAddress, 89_000n)
    })
    const { view, failure } = await refusal('signPsbt', {
      psbt,
      options: { toSignInputs: [{ index: 0 }] },
    })

    expect(view.kind).toBe('refused')
    expect(failure).toEqual({
      code: providerErrorCodes.invalidParams,
      message: "Input 1 spends a coin of this wallet that Saffron isn't signing",
    })
  })

  // A listing commits only to its coin and the output at its index. Once a mempool spend takes the
  // coin out of the read, a site could ask for a whole signature that has the wallet pay its own
  // listing's price while the coin goes to the site.
  it('refuses a coin of the wallet a mempool spend took out of the read, with its listing', async () => {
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
    const { view, failure } = await refusal('signPsbt', { psbt: reuse })

    expect(view.kind).toBe('refused')
    expect(failure).toEqual({
      code: providerErrorCodes.invalidParams,
      message: "Input 1 spends a coin of this wallet that Saffron isn't signing",
    })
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
    const read = holdNextRead()
    const view = approvalView(requestId).catch(() => undefined)

    await read.reached
    leaving.abort()
    await asked
    expect(await failureOf(call('pushTx', { options: { rawtx } }))).toEqual({
      code: providerErrorCodes.requestPending,
      message: "Saffron is still reading for this site's last request. Ask again in a moment.",
    })

    read.finish()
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

  it('answers -1002 for an inscription it would burn, and -1003 when it can’t read a coin', async () => {
    const payment = await paymentAddress('receive', 0)
    const inscribedOutpoint = chain.fund(await ordinalsAddress(), 10_000n)

    chain.inscribe(inscribedOutpoint, fakeInscriptionId('burned'))

    const [funding, inscribed] = await Promise.all(
      [chain.fund(payment, 50_000n), inscribedOutpoint].map(coin),
    )
    const burning = psbtHex((transaction) => {
      transaction.addInput(inputOf(funding as WalletUtxo))
      transaction.addInput(inputOf(inscribed as WalletUtxo))
      pay(transaction, externalAddress, 50_000n)
    })
    const burned = await refusal('signPsbt', { psbt: burning })

    expect(burned.view).toMatchObject({ kind: 'refused' })
    expect(burned.failure).toMatchObject({ code: providerErrorCodes.assetAtRisk })

    const unaddressed = psbtHex((transaction) => {
      transaction.addInput(inputOf(inscribed as WalletUtxo))
      transaction.addInput(inputOf(funding as WalletUtxo))
      transaction.addOutput({ script: Script.encode(['RETURN']), amount: 10_000n })
      pay(transaction, payment, 49_000n)
    })

    expect((await refusal('signPsbt', { psbt: unaddressed })).failure).toEqual({
      code: providerErrorCodes.assetAtRisk,
      message: "Input 0's inscription would land in an output with no address.",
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
