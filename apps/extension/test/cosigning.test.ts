import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  type AddressChain,
  buildBitcoinSend,
  buildInscriptionSend,
  inputOutpoints,
  keyExpressionAt,
  mnemonicToSeed,
  networks,
  transactionIdOf,
  type WalletUtxo,
} from '@saffron/core'
import {
  analyzeWallet,
  deriveScripts,
  loadMiniscript,
  type SpendPath,
  type WalletAnalysis,
} from '@saffron/miniscript'
import { providerErrorCodes } from '@saffron/provider'
import { base64, hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { approvalView, approve, rejectApproval } from '../src/background/provider/approvals'
import { providerHandlers } from '../src/background/provider/provider-handlers'
import { saveContact } from '../src/background/services/address-book'
import { lockedMeanwhileMessage, setOutpointLocked } from '../src/background/services/coin-control'
import {
  changeTakenMessage,
  changeUsedMessage,
  foreignReplacementMessage,
  noLocalKeyMessage,
  notHeldMessage,
  noWalletMessage,
  partialReplacementMessage,
  sharedChangeMessage,
  unsignablePathMessage,
} from '../src/background/services/cosigning'
import { addMiniscriptWallet, miniscriptKey } from '../src/background/services/miniscript-wallets'
import { recordPendingSpends } from '../src/background/services/pending-spends'
import {
  confirmSend,
  expiredMessage,
  planLifetimeMilliseconds,
  prepareBitcoinSend,
  spentMeanwhileMessage,
  uncheckedRecipientMessage,
} from '../src/background/services/send'
import { lock, unlock } from '../src/background/services/session'
import { askSiteAgain } from '../src/background/services/site-window'
import { coinOnPath } from '../src/background/services/spend-paths'
import { syncActiveWallet } from '../src/background/services/sync'
import { requireActiveWallet } from '../src/background/services/wallets'
import { updateAccountState } from '../src/background/state/state-store'
import type { MiniscriptWalletRecord } from '../src/background/state/wallet-state'
import { localPortalUrl as portalUrl } from '../src/config/portal'
import { esploraUrl, externalAddress, type FakeChain, fakeInscriptionId } from './fake-chain'
import {
  call,
  failureOf,
  heardAfterProblem,
  origin,
  page,
  rejectedInSaffron,
  stopWatching,
  waitingRequest,
  watchApprovalWindows,
} from './provider-harness'
import { activeAccountState, startWallet, vaultPassword } from './service-setup'

type Vault = { record: MiniscriptWalletRecord; analysis: WalletAnalysis; path: SpendPath }

let cosigner: string
let secondCosigner: string
let chain: FakeChain
let parentWalletId: string

beforeAll(async () => {
  const cosignerSeed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')

  cosigner = keyExpressionAt(cosignerSeed, "m/87'/1'/0'", networks.regtest)
  secondCosigner = keyExpressionAt(cosignerSeed, "m/87'/1'/1'", networks.regtest)
  loadMiniscript(
    readFileSync(
      new URL('../../../packages/miniscript/wasm/saffron_miniscript_bg.wasm', import.meta.url),
    ),
  )
})

beforeEach(async () => {
  chain = await startWallet()
  parentWalletId = (await requireActiveWallet()).id
  watchApprovalWindows()
})

afterEach(stopWatching)

async function addVault(descriptorOf: (key: string) => string, pathIndex = 0): Promise<Vault> {
  const { key } = await miniscriptKey(parentWalletId)

  await addMiniscriptWallet({ name: '', parentWalletId, text: descriptorOf(key) })

  const record = await requireActiveWallet()

  if (record.kind !== 'miniscript') throw new Error('Expected a miniscript wallet')

  const analysis = analyzeWallet(record.descriptor, 'regtest')

  return { record, analysis, path: analysis.paths[pathIndex] as SpendPath }
}

function multisig(key: string): string {
  return `wsh(multi(2,${key}/<0;1>/*,${cosigner}/<0;1>/*,${secondCosigner}/<0;1>/*))`
}

// Either key signs alone, so the seed's sends from the popup and a cosigner's proposals spend the
// same coins along the same path.
function soloOrCosigned(key: string): string {
  return `wsh(multi(1,${key}/<0;1>/*,${cosigner}/<0;1>/*))`
}

// A send of the active wallet's every coin from the popup, which pays no change.
async function sendEverything(): Promise<string> {
  const preview = await prepareBitcoinSend({
    recipient: externalAddress,
    amount: 'max',
    feeRate: 2,
    pathIndex: 0,
    preimages: [],
    coins: null,
  })

  return (await confirmSend(preview.planId, true)).txid
}

function addressAt(vault: Vault, chain: AddressChain, index: number): string {
  const [derived] = deriveScripts({
    descriptor: vault.record.descriptor,
    network: 'regtest',
    chain,
    indexes: [index],
  })

  return derived?.address ?? ''
}

// What a cosigner's portal would propose: these coins along the path, change at that index.
async function proposal(
  vault: Vault,
  outpoints: string[],
  amount: bigint | 'max',
  feeRate = 2,
  changeIndex = 0,
  recipient = externalAddress,
): Promise<string> {
  const { utxos } = await syncActiveWallet()
  const coins = utxos
    .filter((utxo) => outpoints.includes(`${utxo.txid}:${utxo.vout}`))
    .map((utxo: WalletUtxo) => coinOnPath(utxo, { pathIndex: 0, path: vault.path }))
  const plan = buildBitcoinSend({
    spendable: coins,
    recipient,
    amount,
    feeRate,
    changeAddress: addressAt(vault, 'change', changeIndex),
    network: networks.regtest,
  })

  return hex.encode(Transaction.fromPSBT(base64.decode(plan.psbtBase64)).unsignedTx)
}

function requestSignatures(transaction: string, path: unknown, from = origin) {
  return call('signMiniscriptTransaction', { network: 'regtest', transaction, path }, from)
}

describe('signMiniscriptTransaction', () => {
  it("rebuilds a proposal from Saffron's own coins, signs with the seed's key, and records it", async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const transaction = await proposal(vault, [coin], 20_000n)
    const answer = requestSignatures(transaction, vault.path)
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({
      kind: 'miniscript-transaction',
      txid: transactionIdOf(transaction),
      problem: null,
      transaction: {
        walletName: vault.record.name,
        seedName: 'Wallet 1',
        parentWalletId,
        signingKeys: [0],
        outputs: [
          { address: externalAddress, value: '20000', kind: 'recipient', returns: null },
          { address: addressAt(vault, 'change', 0), kind: 'change', returns: null },
        ],
        inscriptionCount: 0,
        earlier: [],
      },
    })

    await approve(requestId, { walletId: parentWalletId })

    const { signatures } = (await answer) as { signatures: unknown[] }

    expect(signatures).toEqual([{ input: 0, key: 0, signature: expect.stringMatching(/01$/) }])
    expect(await activeAccountState()).toMatchObject({
      reservedChangeIndex: -1,
      cosigned: [{ txid: transactionIdOf(transaction), outpoints: [coin], changeIndex: 0 }],
    })
  })

  it('signs a refresh that pays only its own change address, and holds that index', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const change = addressAt(vault, 'change', 0)
    const transaction = await proposal(vault, [coin], 'max', 2, 0, change)
    const answer = requestSignatures(transaction, vault.path)
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({
      problem: null,
      transaction: { outputs: [{ address: change, kind: 'change', returns: null }] },
    })

    await approve(requestId, { walletId: parentWalletId })
    await answer

    expect(await activeAccountState()).toMatchObject({
      cosigned: [{ txid: transactionIdOf(transaction), outpoints: [coin], changeIndex: 0 }],
    })
  })

  it("holds a signed transaction's change index without moving Saffron's own change past the gap", async () => {
    const vault = await addVault((key) => `wsh(multi(1,${key}/<0;1>/*,${cosigner}/<0;1>/*))`)
    const first = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const second = chain.fund(addressAt(vault, 'receive', 1), 60_000n)
    const answer = requestSignatures(await proposal(vault, [first], 20_000n, 2, 19), vault.path)

    await approvalView(await waitingRequest())
    await approve(await waitingRequest(), { walletId: parentWalletId })
    await answer

    const preview = await prepareBitcoinSend({
      recipient: externalAddress,
      amount: '10000',
      feeRate: 2,
      pathIndex: 0,
      preimages: [],
      coins: null,
    })

    expect(preview.outputs.map((output) => output.address)).toContain(addressAt(vault, 'change', 0))

    requestSignatures(await proposal(vault, [second], 20_000n, 2, 19), vault.path).catch(
      () => undefined,
    )

    expect(await approvalView(await waitingRequest(2))).toMatchObject({
      problem: sharedChangeMessage,
    })
  })

  it('warns about an earlier signed transaction that spends other coins, not about its fee bump', async () => {
    const vault = await addVault(multisig)
    const first = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const second = chain.fund(addressAt(vault, 'receive', 2), 50_000n)
    const signed = await proposal(vault, [first], 'max')

    const answer = requestSignatures(signed, vault.path)

    await approvalView(await waitingRequest())
    await approve(await waitingRequest(), { walletId: parentWalletId })
    await answer

    const other = requestSignatures(await proposal(vault, [second], 'max'), vault.path)
    const otherRequest = await waitingRequest(2)

    expect(await approvalView(otherRequest)).toMatchObject({
      transaction: { earlier: [{ txid: transactionIdOf(signed) }] },
    })

    await rejectApproval(otherRequest)
    await other.catch(() => undefined)

    requestSignatures(await proposal(vault, [first], 'max', 4), vault.path).catch(() => undefined)

    expect(await approvalView(await waitingRequest(3))).toMatchObject({
      problem: null,
      transaction: { earlier: [], replaces: [transactionIdOf(signed)] },
    })
  })

  it('signs change to an address that only a transaction the mempool dropped since paid', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const sent = await proposal(vault, [coin], 20_000n, 2, 0)

    await chain.fetch(`${esploraUrl}tx`, { method: 'POST', body: sent })
    chain.applyBroadcast(transactionIdOf(sent))
    await syncActiveWallet()
    chain.drop(transactionIdOf(sent))

    requestSignatures(await proposal(vault, [coin], 25_000n, 2, 0), vault.path).catch(
      () => undefined,
    )

    expect(await approvalView(await waitingRequest())).toMatchObject({ problem: null })
  })

  it('signs a fee bump for a transaction in the mempool, from the coins Esplora no longer lists', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const sent = await proposal(vault, [coin], 20_000n, 2, 0)
    const bump = await proposal(vault, [coin], 20_000n, 4, 1)

    await chain.fetch(`${esploraUrl}tx`, { method: 'POST', body: sent })
    chain.applyBroadcast(transactionIdOf(sent))

    const child = chain.spendInMempool(`${transactionIdOf(sent)}:0`)
    const answer = requestSignatures(bump, vault.path)
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({
      txid: transactionIdOf(bump),
      problem: null,
      transaction: { replaces: [transactionIdOf(sent)], drops: [child] },
    })

    await approve(requestId, { walletId: parentWalletId })

    expect(await answer).toMatchObject({ signatures: [{ input: 0, key: 0 }] })

    // While only the mempool spends its coin, the bump can still confirm, so a transaction of
    // other coins may not pay its change address.
    const other = chain.fund(addressAt(vault, 'receive', 2), 50_000n)
    const sharing = await proposal(vault, [other], 20_000n, 2, 1)
    const sharingAnswer = requestSignatures(sharing, vault.path)
    const sharingRequest = await waitingRequest(2)

    expect(await approvalView(sharingRequest)).toMatchObject({ problem: sharedChangeMessage })

    await rejectApproval(sharingRequest)
    await sharingAnswer.catch(() => undefined)

    // Once a block takes the first, its coin is gone for good, and the bump with it.
    chain.mine()

    const bumpAnswer = requestSignatures(bump, vault.path)
    const bumpRequest = await waitingRequest(3)

    expect(await approvalView(bumpRequest)).toMatchObject({ problem: notHeldMessage })

    await rejectApproval(bumpRequest)
    await bumpAnswer.catch(() => undefined)
    requestSignatures(sharing, vault.path).catch(() => undefined)

    expect(await approvalView(await waitingRequest(4))).toMatchObject({
      problem: null,
      transaction: { earlier: [] },
    })
  })

  it('refuses a transaction that spends some coins of one it signed earlier, not all of them', async () => {
    const vault = await addVault(multisig)
    const first = chain.fund(addressAt(vault, 'receive', 1), 30_000n)
    const second = chain.fund(addressAt(vault, 'receive', 2), 30_000n)
    const third = chain.fund(addressAt(vault, 'receive', 3), 30_000n)
    const signed = await proposal(vault, [first, second], 50_000n, 2, 0)
    const answer = requestSignatures(signed, vault.path)

    await approvalView(await waitingRequest())
    await approve(await waitingRequest(), { walletId: parentWalletId })
    await answer
    requestSignatures(await proposal(vault, [first, third], 50_000n, 4, 1), vault.path).catch(
      () => undefined,
    )

    expect(await approvalView(await waitingRequest(2))).toMatchObject({
      problem: partialReplacementMessage(transactionIdOf(signed)),
    })
  })

  it('refuses a transaction that spends some coins of one in the mempool, not all of them', async () => {
    const vault = await addVault(multisig)
    const first = chain.fund(addressAt(vault, 'receive', 1), 30_000n)
    const second = chain.fund(addressAt(vault, 'receive', 2), 30_000n)
    const third = chain.fund(addressAt(vault, 'receive', 3), 30_000n)
    const sent = await proposal(vault, [first, second], 50_000n, 2, 0)
    const partial = await proposal(vault, [first, third], 50_000n, 4, 1)

    await chain.fetch(`${esploraUrl}tx`, { method: 'POST', body: sent })
    chain.applyBroadcast(transactionIdOf(sent))
    requestSignatures(partial, vault.path).catch(() => undefined)

    expect(await approvalView(await waitingRequest())).toMatchObject({
      problem: partialReplacementMessage(transactionIdOf(sent)),
    })
  })

  it('reads one spender for junk coins before refusing them, however many there are', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const transaction = Transaction.fromRaw(hex.decode(await proposal(vault, [coin], 'max')))

    for (let index = 0; index < 50; index += 1) {
      transaction.addInput({ txid: hex.decode('ee'.repeat(32)), index, sequence: 0xfffffffd })
    }

    const before = chain.requests.length

    requestSignatures(hex.encode(transaction.unsignedTx), vault.path).catch(() => undefined)

    expect(await approvalView(await waitingRequest())).toMatchObject({
      problem: expect.any(String),
    })
    expect(
      chain.requests.slice(before).filter((url) => url.includes('txs/outspends')),
    ).toHaveLength(1)
  })

  it('stops at a coin that a transaction in the mempool spends with coins of someone else', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const [pendingTxid = ''] = chain.fund(externalAddress, 50_000n, { confirmed: false }).split(':')
    const pendingHex = await (await chain.fetch(`${esploraUrl}tx/${pendingTxid}/hex`)).text()
    const [theirs = ''] = inputOutpoints(pendingHex)
    const [theirTxid = '', theirIndex = ''] = theirs.split(':')
    const transaction = Transaction.fromRaw(hex.decode(await proposal(vault, [coin], 'max')))

    transaction.addInput({
      txid: hex.decode(theirTxid),
      index: Number(theirIndex),
      sequence: 0xfffffffd,
    })

    const before = chain.requests.length

    requestSignatures(hex.encode(transaction.unsignedTx), vault.path).catch(() => undefined)

    expect(await approvalView(await waitingRequest())).toMatchObject({
      problem: foreignReplacementMessage,
    })
    expect(
      chain.requests.slice(before).filter((url) => url.endsWith(`${pendingTxid}/hex`)),
    ).toHaveLength(0)
  })

  // Whoever made the transaction chose the inscription it moves, and any site may ask: one that
  // spoke of a cheap inscription could hand over a transaction that moves a valuable one on a coin
  // of the same postage.
  it('names the inscription and checks the contact lane in the transaction it signs', async () => {
    const vault = await addVault(multisig)
    const inscribed = chain.fund(addressAt(vault, 'receive', 0), 10_000n)
    const inscription = fakeInscriptionId('moved')

    chain.inscribe(inscribed, inscription)
    chain.fund(addressAt(vault, 'receive', 1), 50_000n)

    const { utxos } = await syncActiveWallet()
    const coins = utxos.map((utxo: WalletUtxo) =>
      coinOnPath(utxo, { pathIndex: 0, path: vault.path }),
    )
    const plan = buildInscriptionSend({
      inscriptionUtxo: coins.find(
        (coin) => `${coin.txid}:${coin.vout}` === inscribed,
      ) as WalletUtxo,
      spendable: coins,
      recipient: externalAddress,
      feeRate: 2,
      changeAddress: addressAt(vault, 'change', 0),
      network: networks.regtest,
    })
    const transaction = hex.encode(Transaction.fromPSBT(base64.decode(plan.psbtBase64)).unsignedTx)

    await saveContact({ name: 'Mira', bitcoinAddress: externalAddress, ordinalsAddress: null })
    const answer = requestSignatures(transaction, vault.path)
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({
      problem: null,
      transaction: {
        outputs: [
          { address: externalAddress, value: '10000', kind: 'inscription' },
          { kind: 'change' },
        ],
        contactWarnings: [
          {
            recipient: externalAddress,
            kind: 'inscription',
            check: { kind: 'contact', contactName: 'Mira', lane: 'bitcoin' },
          },
        ],
        inscriptions: [{ id: inscription, number: 0 }],
        inscriptionCount: 1,
      },
    })
    await expect(approve(requestId, { walletId: parentWalletId })).rejects.toThrow(
      uncheckedRecipientMessage,
    )
    await approve(requestId, { walletId: parentWalletId, recipientChecked: true })
    await expect(answer).resolves.toMatchObject({ signatures: expect.any(Array) })
  })

  it("shows why it won't sign", async () => {
    const vault = await addVault(multisig)
    const ordinals = chain.fund(addressAt(vault, 'receive', 0), 50_000n)
    const transaction = await proposal(vault, [ordinals], 'max')

    requestSignatures(transaction, vault.path).catch(() => undefined)

    expect(await approvalView(await waitingRequest())).toMatchObject({
      transaction: null,
      problem: expect.stringContaining('Input 0 is protected'),
    })
    expect((await failureOf(requestSignatures(transaction, vault.path))).code).toBe(
      providerErrorCodes.requestPending,
    )
  })

  it("refuses a coin whose funding transaction doesn't pay what Esplora lists", async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)

    chain.misstateValue(coin, 40_000n)

    const answer = requestSignatures(await proposal(vault, [coin], 20_000n), vault.path)
    const requestId = await waitingRequest()

    await expect(approvalView(requestId)).rejects.toThrow(
      "isn't what its previous transaction pays",
    )
    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  it("refuses a path that isn't the wallet's own, or that the seed has no key on", async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const transaction = await proposal(vault, [coin], 'max')
    const loosened = { ...vault.path, signers: [{ threshold: 1, keys: [0, 1, 2] }] }

    requestSignatures(transaction, loosened).catch(() => undefined)

    expect(await approvalView(await waitingRequest())).toMatchObject({ problem: noWalletMessage })

    stopWatching()
    watchApprovalWindows()

    const keyPath = await addVault(
      (key) => `tr(${cosigner}/<0;1>/*,{pk(${key}/<0;1>/*),pk(${secondCosigner}/<0;1>/*)})`,
    )
    const keyPathCoin = chain.fund(addressAt(keyPath, 'receive', 1), 50_000n)

    expect(keyPath.path.branch.kind).toBe('key')

    requestSignatures(await proposal(keyPath, [keyPathCoin], 'max'), keyPath.path).catch(
      () => undefined,
    )

    expect(await approvalView(await waitingRequest())).toMatchObject({
      problem: noLocalKeyMessage,
    })
  })

  // Any page may ask, so only a trusted portal hears why: another would learn which wallets and
  // coins Saffron holds from each window the user closes.
  it("tells only a trusted portal why it won't sign", async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const spent = await proposal(vault, [coin], 20_000n)
    const loosened = { ...vault.path, signers: [{ threshold: 1, keys: [0, 1, 2] }] }

    await chain.fetch(`${esploraUrl}tx`, { method: 'POST', body: spent })
    chain.applyBroadcast(transactionIdOf(spent))
    chain.mine()

    for (const [path, problem] of [
      [loosened, noWalletMessage],
      [vault.path, notHeldMessage],
    ] as const) {
      const toldWhy = { code: providerErrorCodes.invalidParams, message: problem }

      expect(await heardAfterProblem(() => requestSignatures(spent, path), problem)).toEqual([
        rejectedInSaffron,
        rejectedInSaffron,
      ])
      expect(
        await heardAfterProblem(() => requestSignatures(spent, path, portalUrl), problem),
      ).toEqual([toldWhy, toldWhy])
    }
  })

  // A page that left its request can ask again at once. Whether Saffron still reads for the one it
  // left would tell it that a wallet here has the path, so the answer is the same either way.
  it('answers a site that left its request the same, whether or not a wallet here has the path', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const transaction = await proposal(vault, [coin], 20_000n)
    const loosened = { ...vault.path, signers: [{ threshold: 1, keys: [0, 1, 2] }] }
    const askedAgain = async (path: SpendPath, reading: Promise<unknown> | null) => {
      const leaving = new AbortController()
      const params = { network: 'regtest', transaction, path }
      const left = providerHandlers.signMiniscriptTransaction(origin, params, leaving.signal)
      const view = approvalView(await waitingRequest(page.requests.length + 1)).catch(
        () => undefined,
      )

      await (reading ?? view)
      leaving.abort()
      await left.catch(() => undefined)

      const again = requestSignatures(transaction, path)
      const opened = waitingRequest(page.requests.length + 1)
      const heard = await Promise.race([failureOf(again), opened.then(() => 'A window opened')])

      if (heard === 'A window opened') await rejectApproval(await opened)

      return { heard, view }
    }

    const withoutWallet = await askedAgain(loosened, null)
    const scan = chain.hold('addresses/txs?max_txs=5')
    const withWallet = await askedAgain(vault.path, scan.held)

    scan.release()
    await withWallet.view

    expect(withoutWallet.heard).toBe('A window opened')
    expect(withWallet.heard).toBe('A window opened')
  })

  it('signs a hash path, whose secret the broadcaster adds, but not signers the hash could replace', async () => {
    const digest = createHash('sha256').update(new Uint8Array(32).fill(7)).digest('hex')
    const vault = await addVault(
      (key) =>
        `tr(${cosigner}/<0;1>/*,and_v(v:pk(${key}/<0;1>/*),or_d(pk(${secondCosigner}/<0;1>/*),sha256(${digest}))))`,
    )
    const along = (hashes: number): Vault => ({
      ...vault,
      path: vault.analysis.paths.find(
        (path) => path.branch.kind === 'leaf' && path.hashes.length === hashes,
      ) as SpendPath,
    })
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)

    requestSignatures(await proposal(along(0), [coin], 'max'), along(0).path).catch(() => undefined)

    expect(await approvalView(await waitingRequest())).toMatchObject({
      problem: unsignablePathMessage,
    })

    stopWatching()
    watchApprovalWindows()
    requestSignatures(await proposal(along(1), [coin], 'max'), along(1).path).catch(() => undefined)

    expect(await approvalView(await waitingRequest())).toMatchObject({ problem: null })
  })

  it("refuses to sign once Saffron's own send took the change address while the window was open", async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const transaction = await proposal(vault, [coin], 20_000n)
    const answer = requestSignatures(transaction, vault.path)
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({ problem: null })

    await updateAccountState(vault.record.id, 'regtest', (current) => ({
      ...current,
      reservedChangeIndex: 0,
    }))

    await expect(approve(requestId, { walletId: parentWalletId })).rejects.toThrow(
      changeTakenMessage,
    )
    await rejectApproval(requestId)
    await answer.catch(() => undefined)

    const again = requestSignatures(transaction, vault.path)

    expect(await approvalView(await waitingRequest(2))).toMatchObject({
      problem: changeTakenMessage,
    })
    await rejectApproval(await waitingRequest(2))
    await again.catch(() => undefined)
  })

  it("signs a bump that keeps the change of one it signed, past Saffron's own sends", async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const signed = await proposal(vault, [coin], 20_000n, 2, 0)
    const answer = requestSignatures(signed, vault.path)

    await approvalView(await waitingRequest())
    await approve(await waitingRequest(), { walletId: parentWalletId })
    await answer
    await updateAccountState(vault.record.id, 'regtest', (current) => ({
      ...current,
      reservedChangeIndex: 1,
    }))

    const bump = requestSignatures(await proposal(vault, [coin], 20_000n, 4, 0), vault.path)
    const bumpRequest = await waitingRequest(2)

    expect(await approvalView(bumpRequest)).toMatchObject({ problem: null })

    await approve(bumpRequest, { walletId: parentWalletId })
    await bump
  })

  it('refuses to sign once another window signed a transaction it conflicts with', async () => {
    const vault = await addVault(multisig)
    const [first, second] = [
      chain.fund(addressAt(vault, 'receive', 1), 50_000n),
      chain.fund(addressAt(vault, 'receive', 2), 50_000n),
    ]
    const transaction = await proposal(vault, [second], 20_000n)
    const answer = requestSignatures(transaction, vault.path)
    const requestId = await waitingRequest()
    const signedElsewhere = (outpoints: string[]) =>
      updateAccountState(vault.record.id, 'regtest', (current) => ({
        ...current,
        cosigned: [
          { txid: 'ee'.repeat(32), outpoints, changeIndex: 0, signedAt: 0, leaving: '1000' },
        ],
      }))

    expect(await approvalView(requestId)).toMatchObject({ problem: null })

    await signedElsewhere([second, first])
    await expect(approve(requestId, { walletId: parentWalletId })).rejects.toThrow(
      partialReplacementMessage('ee'.repeat(32)),
    )

    await signedElsewhere([first])
    await expect(approve(requestId, { walletId: parentWalletId })).rejects.toThrow(
      sharedChangeMessage,
    )
    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  it('refuses to sign once the user locked a coin while the window was open', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const answer = requestSignatures(await proposal(vault, [coin], 20_000n), vault.path)
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({ problem: null })

    await setOutpointLocked(coin, true)

    await expect(approve(requestId, { walletId: parentWalletId })).rejects.toThrow(
      lockedMeanwhileMessage,
    )
    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  it('refuses to sign once another transaction paid the change address while the window was open', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const answer = requestSignatures(await proposal(vault, [coin], 20_000n), vault.path)
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({ problem: null })

    chain.fund(addressAt(vault, 'change', 0), 1_000n, { confirmed: false })

    await expect(approve(requestId, { walletId: parentWalletId })).rejects.toThrow(
      changeUsedMessage,
    )
    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  // Esplora may list the coin for a while after the send, and cosigners could broadcast what was
  // signed here to replace it.
  it('refuses to sign once a send from the popup spent a coin while the window was open', async () => {
    const vault = await addVault(soloOrCosigned)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const answer = requestSignatures(await proposal(vault, [coin], 'max', 4), vault.path)
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({ problem: null })

    await sendEverything()

    await expect(approve(requestId, { walletId: parentWalletId })).rejects.toThrow(
      `${spentMeanwhileMessage} ${askSiteAgain}`,
    )
    expect((await activeAccountState()).cosigned).toEqual([])

    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  // The coins of a broadcast of Saffron's own stay out of the check's read, so only one recorded
  // since the window opened can be of a transaction the window named.
  it('signs a replacement once Saffron itself broadcast the transaction the window said it replaces', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const sent = await proposal(vault, [coin], 20_000n, 2, 0)
    const bump = await proposal(vault, [coin], 20_000n, 4, 1)

    await chain.fetch(`${esploraUrl}tx`, { method: 'POST', body: sent })
    chain.applyBroadcast(transactionIdOf(sent))

    const answer = requestSignatures(bump, vault.path)
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({
      problem: null,
      transaction: { replaces: [transactionIdOf(sent)] },
    })

    await recordPendingSpends(
      { walletId: vault.record.id, network: 'regtest' },
      transactionIdOf(sent),
      [coin],
    )
    await approve(requestId, { walletId: parentWalletId })

    expect(await answer).toMatchObject({ signatures: [{ input: 0, key: 0 }] })
  })

  it('opens the window to unlock Saffron first, then checks the transaction', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const transaction = await proposal(vault, [coin], 20_000n)

    await lock()

    const answer = requestSignatures(transaction, vault.path)
    const requestId = await waitingRequest()

    await expect(approvalView(requestId)).rejects.toThrow('Saffron is locked')
    await unlock(vaultPassword)
    expect(await approvalView(requestId)).toMatchObject({ problem: null })
    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  // A view loaded again, as after a lock, is what the window shows from then on.
  it('reads the wallet again for a view loaded again after a lock, and shows what arose meanwhile', async () => {
    const vault = await addVault(multisig)
    const [first, second] = [
      chain.fund(addressAt(vault, 'receive', 1), 50_000n),
      chain.fund(addressAt(vault, 'receive', 2), 50_000n),
    ]
    const answer = requestSignatures(await proposal(vault, [second], 20_000n, 2, 1), vault.path)
    const requestId = await waitingRequest()
    const signedElsewhere = 'ee'.repeat(32)

    expect(await approvalView(requestId)).toMatchObject({
      problem: null,
      transaction: { earlier: [] },
    })

    await updateAccountState(vault.record.id, 'regtest', (current) => ({
      ...current,
      cosigned: [
        { txid: signedElsewhere, outpoints: [first], changeIndex: 0, signedAt: 0, leaving: '1000' },
      ],
    }))
    await lock()
    await unlock(vaultPassword)

    expect(await approvalView(requestId)).toMatchObject({
      problem: null,
      transaction: { earlier: [{ txid: signedElsewhere }] },
    })

    await setOutpointLocked(second, true)
    await lock()
    await unlock(vaultPassword)

    expect(await approvalView(requestId)).toMatchObject({
      transaction: null,
      problem: expect.stringContaining('locked'),
    })
    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  it('signs only while the last review is fresh', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const answer = requestSignatures(await proposal(vault, [coin], 20_000n), vault.path)
    const requestId = await waitingRequest()

    expect(await approvalView(requestId)).toMatchObject({ problem: null })
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + planLifetimeMilliseconds + 1)

    await expect(approve(requestId, { walletId: parentWalletId })).rejects.toThrow(
      `${expiredMessage} ${askSiteAgain}`,
    )
    expect((await activeAccountState()).cosigned).toEqual([])

    expect(await approvalView(requestId)).toMatchObject({ problem: null })
    await approve(requestId, { walletId: parentWalletId })
    expect(await answer).toMatchObject({ signatures: [{ input: 0, key: 0 }] })
  })

  it('signs nothing for a window whose view never loaded', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const answer = requestSignatures(await proposal(vault, [coin], 20_000n), vault.path)
    const requestId = await waitingRequest()

    await expect(approve(requestId, { walletId: parentWalletId })).rejects.toThrow(
      "Saffron can't sign this transaction",
    )
    expect((await activeAccountState()).cosigned).toEqual([])

    await rejectApproval(requestId)
    await answer.catch(() => undefined)
  })

  it('refuses a transaction or path it cannot read without opening a window', async () => {
    const vault = await addVault(multisig)
    const coin = chain.fund(addressAt(vault, 'receive', 1), 50_000n)
    const transaction = await proposal(vault, [coin], 'max')

    expect(await failureOf(requestSignatures('zz', vault.path))).toMatchObject({
      code: providerErrorCodes.invalidParams,
    })
    expect(
      await failureOf(call('signMiniscriptTransaction', { network: 'regtest', transaction })),
    ).toMatchObject({
      code: providerErrorCodes.invalidParams,
      message: 'path must be a spend path',
    })
    expect(page.requests).toEqual([])
  })
})
