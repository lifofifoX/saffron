import { networks, outpointOf, parseAddress, type WalletUtxo } from '@saffron/core'
import { providerErrorCodes } from '@saffron/provider'
import { base64, hex } from '@scure/base'
import { bip32Path, SigHash, Transaction } from '@scure/btc-signer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { approvalView, approve, rejectApproval } from '../src/background/provider/approvals'
import { ledgerBip322Message } from '../src/background/provider/site-views'
import { signRequestOnLedgerMessage } from '../src/background/services/ledger-signing'
import { chooseOrdinalsAddress, newOrdinalsAddress } from '../src/background/services/receive'
import { LockedError, lock, unlock } from '../src/background/services/session'
import { invalidateSync, syncActiveWallet } from '../src/background/services/sync'
import { walletAddresses } from '../src/background/services/wallet-addresses'
import { addLedgerWallet, requireActiveWallet } from '../src/background/services/wallets'
import { otherNetworkMessage } from '../src/background/state/wallet-state'
import type { LedgerMessageApproval } from '../src/shared/approval-types'
import { externalAddress, type FakeChain, fakeInscriptionId } from './fake-chain'
import {
  call,
  callWbip,
  connect,
  failureOf,
  openWindows,
  page,
  rejectedInSaffron,
  stopWatching,
  waitingRequest,
  watchApprovalWindows,
} from './provider-harness'
import { asMainnetBuild, paymentAddress, startWallet, vaultPassword } from './service-setup'
import { type Ledger, ledgerOf, signLikeLedger, signMessageLikeLedger } from './software-ledger'

const network = networks.regtest
const firstOrdinalsPath = "m/86'/1'/0'/0/0"
const generatorPoint = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const lurePath = "m/84'/1'/0'/0/5"

let chain: FakeChain
let ledger: Ledger
let walletId: string

async function ordinals() {
  return (await walletAddresses(await requireActiveWallet(), network)).ordinals(0)
}

async function coin(outpoint: string): Promise<WalletUtxo> {
  invalidateSync()

  const found = (await syncActiveWallet()).utxos.find((utxo) => outpointOf(utxo) === outpoint)

  if (!found) throw new Error(`${outpoint} isn't the wallet's`)

  return found
}

function fingerprintOf({ keys }: Ledger): number {
  return Number.parseInt(keys.fingerprint, 16)
}

function signedMessage({ path, vaultSession }: LedgerMessageApproval, text: string) {
  return {
    kind: 'messages' as const,
    messages: [signMessageLikeLedger(ledger, path, text)],
    vaultSession,
  }
}

function inputOf(utxo: { txid: string; vout: number; value: bigint; scriptPubKey: string }) {
  return {
    txid: utxo.txid,
    index: utxo.vout,
    witnessUtxo: { script: hex.decode(utxo.scriptPubKey), amount: utxo.value },
  }
}

function pay(transaction: Transaction, address: string, value: bigint): void {
  transaction.addOutput({ script: parseAddress(address, network).scriptPubKey, amount: value })
}

async function windowFor(method: 'signMessage' | 'signPsbt' | 'sendBitcoin', params: unknown) {
  const answer = call(method, params).catch((error: unknown) => error)
  const requestId = await waitingRequest(page.requests.length + 1)

  return { requestId, view: await approvalView(requestId), answer }
}

beforeEach(async () => {
  chain = await startWallet()
  watchApprovalWindows()
  ledger = await ledgerOf()
  walletId = (await addLedgerWallet({ name: 'Nano', network: 'regtest', keys: ledger.keys })).id
  await connect()
})

afterEach(stopWatching)

describe('a Ledger wallet on a site', () => {
  it('connects with its ordinals address as the account', async () => {
    expect(await call('getAccounts', {})).toEqual([(await ordinals()).address])
    expect(await openWindows()).toBe(0)
  })

  it('says it is a Ledger wallet', async () => {
    expect(await call('getWalletInfo', null)).toEqual({ kind: 'ledger', policy: null })
  })

  it('refuses to connect in a build that runs another network than its keys are for', async () => {
    asMainnetBuild()

    const refused = call('requestAccounts', {})
    const requestId = await waitingRequest(2)

    expect(await approvalView(requestId)).toMatchObject({
      kind: 'refused',
      problem: expect.stringContaining(otherNetworkMessage),
    })
    await rejectApproval(requestId)
    expect(await failureOf(refused)).toEqual(rejectedInSaffron)
  })

  it('accepts only Legacy signatures from the reviewed Ledger key and vault session', async () => {
    const { requestId, view, answer } = await windowFor('signMessage', { text: 'hello' })
    if (view.kind !== 'sign-message' || !view.ledger) throw new Error('No Ledger step')

    expect(view.ledger).toMatchObject({
      network: 'regtest',
      keys: ledger.keys,
      path: firstOrdinalsPath,
    })
    await expect(approve(requestId, { walletId })).rejects.toThrow(signRequestOnLedgerMessage)
    await expect(
      approve(requestId, { walletId, ledger: signedMessage(view.ledger, 'other') }),
    ).rejects.toThrow("The Ledger's signature for message 1 doesn't verify")

    const signed = signedMessage(view.ledger, 'hello')

    await lock()
    await unlock(vaultPassword)
    const refreshed = await approvalView(requestId)
    if (refreshed.kind !== 'sign-message' || !refreshed.ledger) throw new Error('No Ledger step')
    await expect(approve(requestId, { walletId, ledger: signed })).rejects.toBeInstanceOf(
      LockedError,
    )
    const fresh = signedMessage(refreshed.ledger, 'hello')
    await approve(requestId, { walletId, ledger: fresh })
    expect(await answer).toBe(fresh.messages[0])
  })

  it('has the device sign with the key of the primary protected address', async () => {
    await syncActiveWallet()
    await newOrdinalsAddress()
    await chooseOrdinalsAddress({ index: 1 })

    const { requestId, view, answer } = await windowFor('signMessage', { text: 'hello' })
    if (view.kind !== 'sign-message' || !view.ledger) throw new Error('No Ledger step')

    expect(view.ledger.path).toBe("m/86'/1'/0'/0/1")
    await expect(
      approve(requestId, {
        walletId,
        ledger: signedMessage({ ...view.ledger, path: firstOrdinalsPath }, 'hello'),
      }),
    ).rejects.toThrow("The Ledger's signature for message 1 doesn't verify")

    const signed = signedMessage(view.ledger, 'hello')

    await approve(requestId, { walletId, ledger: signed })
    expect(await answer).toBe(signed.messages[0])
  })

  it('refuses BIP-322 messages with 4200', async () => {
    const { requestId, view, answer } = await windowFor('signMessage', {
      text: 'hello',
      type: 'bip322-simple',
    })

    expect(view).toMatchObject({ kind: 'refused', problem: ledgerBip322Message })
    await rejectApproval(requestId)
    expect(await failureOf(Promise.reject(await answer))).toMatchObject({
      code: providerErrorCodes.unsupported,
    })
  })

  it("answers WBIP addresses as a Ledger's, and refuses WBIP's BIP-322 default with 4200", async () => {
    expect(await callWbip('getAddresses', { purposes: ['ordinals', 'payment'] })).toMatchObject({
      addresses: [{ walletType: 'ledger' }, { walletType: 'ledger' }],
    })

    const answer = callWbip('signMessage', {
      address: (await ordinals()).address,
      message: 'hello',
    }).catch((error: unknown) => error)
    const requestId = await waitingRequest(page.requests.length + 1)

    expect(await approvalView(requestId)).toMatchObject({
      kind: 'refused',
      problem: ledgerBip322Message,
    })
    await rejectApproval(requestId)
    expect(await failureOf(Promise.reject(await answer))).toMatchObject({
      code: providerErrorCodes.unsupported,
    })
  })

  it("signs a PSBT's own inputs on the device, never another's that claims to be its", async () => {
    const first = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const second = await coin(chain.fund(await paymentAddress('receive', 1), 30_000n))
    const [foreignTxid = '', foreignVout = '0'] = chain.fund(externalAddress, 20_000n).split(':')
    const lure = [
      [
        hex.decode(generatorPoint),
        { fingerprint: fingerprintOf(ledger), path: bip32Path(lurePath) },
      ],
    ]
    const transaction = new Transaction({ allowUnknownOutputs: true })

    transaction.addInput(inputOf(first))
    transaction.addInput(inputOf(second))
    transaction.addInput({
      txid: foreignTxid,
      index: Number(foreignVout),
      witnessUtxo: { script: parseAddress(externalAddress, network).scriptPubKey, amount: 20_000n },
      bip32Derivation: lure,
    } as never)
    pay(transaction, externalAddress, 99_000n)

    const { requestId, view, answer } = await windowFor('signPsbt', {
      psbt: hex.encode(transaction.toPSBT()),
      options: { autoFinalized: false },
    })

    if (view.kind !== 'sign-psbt' || !view.ledger) throw new Error('No Ledger step')

    const [{ psbtBase64, lanes } = { psbtBase64: '', lanes: [] }] = view.ledger.psbts
    const device = Transaction.fromPSBT(base64.decode(psbtBase64))
    const signatures = signLikeLedger(ledger, psbtBase64)

    expect(lanes).toEqual(['payment'])
    expect(device.getInput(0).nonWitnessUtxo).toBeDefined()
    expect(device.getInput(2).bip32Derivation).toBeUndefined()
    expect(signatures.map(({ inputIndex }) => inputIndex)).toEqual([0, 1])
    await expect(approve(requestId, { walletId })).rejects.toThrow(signRequestOnLedgerMessage)
    await approve(requestId, { walletId, ledger: { kind: 'psbts', psbts: [signatures] } })

    const signed = Transaction.fromPSBT(hex.decode((await answer) as string))

    expect(signed.getInput(0).partialSig).toHaveLength(1)
    expect(signed.getInput(1).partialSig).toHaveLength(1)
    expect(signed.getInput(2).partialSig).toBeUndefined()
  })

  it('warns about the unsigned wallet input and asks the Ledger for only the selected signature', async () => {
    const first = await coin(chain.fund(await paymentAddress('receive', 0), 50_000n))
    const second = await coin(chain.fund(await paymentAddress('receive', 1), 30_000n))
    const transaction = new Transaction({ allowUnknownOutputs: true })

    transaction.addInput(inputOf(first))
    transaction.addInput(inputOf(second))
    pay(transaction, externalAddress, 79_000n)

    const { requestId, view, answer } = await windowFor('signPsbt', {
      psbt: hex.encode(transaction.toPSBT()),
      options: { toSignInputs: [{ index: 0 }] },
    })

    expect(view).toMatchObject({
      kind: 'sign-psbt',
      psbts: [
        {
          ownNotices: expect.arrayContaining([expect.stringContaining('Input 1')]),
        },
      ],
    })
    if (view.kind !== 'sign-psbt' || !view.ledger) throw new Error('No Ledger step')
    const signatures = signLikeLedger(ledger, view.ledger.psbts[0]?.psbtBase64 ?? '')
    expect(signatures.map(({ inputIndex }) => inputIndex)).toEqual([0])
    await approve(requestId, { walletId, ledger: { kind: 'psbts', psbts: [signatures] } })
    const signed = Transaction.fromPSBT(hex.decode((await answer) as string))
    expect(signed.getInput(0).finalScriptWitness).toBeDefined()
    expect(signed.getInput(1).finalScriptWitness).toBeUndefined()
  })

  it('signs a Taproot listing on the Ledger and reads only the missing foreign coin', async () => {
    const outpoint = chain.fund((await ordinals()).address, 10_000n)

    chain.inscribe(outpoint, fakeInscriptionId('listed'))

    const inscribed = await coin(outpoint)
    const transaction = new Transaction({ allowUnknownOutputs: true })

    transaction.addInput({ ...inputOf(inscribed), sighashType: SigHash.SINGLE_ANYONECANPAY })
    const [missing = '', missingVout = '0'] = chain.fund(externalAddress, 1_000n).split(':')
    const [embedded = '', embeddedVout = '0'] = chain.fund(externalAddress, 2_000n).split(':')
    transaction.addInput({ txid: missing, index: Number(missingVout) })
    transaction.addInput({
      txid: embedded,
      index: Number(embeddedVout),
      witnessUtxo: { script: parseAddress(externalAddress, network).scriptPubKey, amount: 2_000n },
    })
    pay(transaction, await paymentAddress('receive', 0), 50_000n)

    const { requestId, view, answer } = await windowFor('signPsbt', {
      psbt: hex.encode(transaction.toPSBT()),
    })

    if (view.kind !== 'sign-psbt' || !view.ledger) throw new Error('No Ledger step')

    expect(view.ledger.psbts[0]?.lanes).toEqual(['ordinals'])
    expect(chain.requests.some((url) => url.endsWith(`/tx/${missing}/hex`))).toBe(true)
    expect(chain.requests.some((url) => url.includes(`/tx/${embedded}`))).toBe(false)

    const signatures = signLikeLedger(ledger, view.ledger.psbts[0]?.psbtBase64 ?? '')

    await approve(requestId, { walletId, ledger: { kind: 'psbts', psbts: [signatures] } })

    const signed = Transaction.fromPSBT(hex.decode((await answer) as string))

    expect(signed.getInput(0).finalScriptWitness?.[0]?.at(-1)).toBe(SigHash.SINGLE_ANYONECANPAY)
    expect(signed.getInput(1).witnessUtxo?.amount).toBe(1_000n)
  })

  it('sends what a site asks for once the device signed it', async () => {
    chain.fund(await paymentAddress('receive', 0), 100_000n)

    const { requestId, view, answer } = await windowFor('sendBitcoin', {
      toAddress: externalAddress,
      satoshis: 10_000,
    })

    if (view.kind !== 'send' || !view.ledger) throw new Error('No Ledger step')

    const [{ psbtBase64, lanes } = { psbtBase64: '', lanes: [] }] = view.ledger.psbts

    expect(lanes).toEqual(['payment'])
    await expect(approve(requestId, { walletId })).rejects.toThrow(signRequestOnLedgerMessage)
    await approve(requestId, {
      walletId,
      ledger: { kind: 'psbts', psbts: [signLikeLedger(ledger, psbtBase64)] },
    })
    expect(await answer).toMatch(/^[0-9a-f]{64}$/)
  })
})
