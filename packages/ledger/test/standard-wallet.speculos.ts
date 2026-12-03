import SpeculosHttpTransport from '@ledgerhq/hw-transport-node-speculos-http'
import {
  buildBitcoinSend,
  buildInscriptionSend,
  createStandardAccount,
  type DerivedAddress,
  finalizeWithSignatures,
  type KeySpend,
  mnemonicToSeed,
  networks,
  ordinalsAddress,
  parseAddress,
  paymentAddress,
  readSitePsbt,
  type StandardAccount,
  signSitePsbtWithSignatures,
  sitePsbtForDevice,
  transactionIdOf,
  unsignedTransactionOf,
  verifyLegacyMessage,
  type WalletUtxo,
  withKeyOrigins,
  withKeyVersions,
} from '@saffron/core'
import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { RawOldTx } from '@scure/btc-signer/script.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  type LedgerAccountKeys,
  type LedgerSession,
  type StandardLane,
  sessionOver,
  showStandardAddress,
  signStandardMessage,
  signStandardPsbt,
  standardAccountKeys,
} from '../src'
import { SpeculosDevice } from './speculos-device'

const speculosUrl = process.env.LEDGER_SPECULOS_URL
const mnemonic = process.env.LEDGER_TEST_MNEMONIC

if (!speculosUrl || !mnemonic) throw new Error('Run the Ledger tests with pnpm test:ledger')

const network = networks.regtest
const recipient = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080'
const device = new SpeculosDevice(speculosUrl)
let transport: SpeculosHttpTransport
let session: LedgerSession
let keys: LedgerAccountKeys
let account: StandardAccount

beforeAll(async () => {
  const { protocol, hostname, port } = new URL(speculosUrl)

  transport = await SpeculosHttpTransport.open({
    baseURL: `${protocol}//${hostname}`,
    apiPort: port,
  })
  session = await sessionOver(transport, 'regtest')
  keys = await standardAccountKeys(session)
  account = createStandardAccount(await mnemonicToSeed(mnemonic, ''), network)
})

afterAll(async () => {
  await transport?.close()
})

// A coin with a previous transaction of its own, which the device checks SegWit v0 amounts with.
function coinAt(address: DerivedAddress, value: bigint, id: number, inscribed = false): WalletUtxo {
  const script = parseAddress(address.address, network).scriptPubKey
  const previous = RawOldTx.encode({
    version: 2,
    inputs: [
      {
        txid: new Uint8Array(32).fill(id),
        index: 0,
        finalScriptSig: new Uint8Array(),
        sequence: 0,
      },
    ],
    outputs: [{ amount: value, script }],
    lockTime: 0,
  })

  return {
    txid: Transaction.fromRaw(previous, { allowUnknownInputs: true }).id,
    vout: 0,
    value,
    address: address.address,
    scriptPubKey: hex.encode(script),
    role: address.scriptType === 'p2tr' ? 'ordinals' : 'receive',
    spend: spendOf(address),
    confirmations: 6,
    lockStartTime: 1_700_000_000,
    inscriptions: inscribed ? [`${'ab'.repeat(32)}i0`] : [],
    inscriptionCount: inscribed ? 1 : 0,
    indexed: true,
    ...(address.scriptType === 'p2tr' ? {} : { previousTransactionHex: hex.encode(previous) }),
  }
}

function spendOf(address: DerivedAddress): KeySpend {
  return {
    kind: 'key',
    scriptType: address.scriptType,
    publicKey: hex.encode(address.publicKey),
    path: address.path,
  }
}

it('reads the two account keys the seed derives, written as tpub', () => {
  const asDevice = (key: string) =>
    withKeyVersions(key, networks.mainnet.extendedKeyVersions, network.extendedKeyVersions)

  expect(keys).toEqual({
    fingerprint: 'f5acc2fd',
    ordinalsExtendedPublicKey: asDevice(account.ordinalsExtendedPublicKey),
    paymentExtendedPublicKey: asDevice(account.paymentExtendedPublicKey),
  })
})

it('shows the ordinals and payment addresses Saffron derives, and stops on another', async () => {
  await device.approving(() =>
    showStandardAddress(
      session,
      keys,
      'ordinals',
      'receive',
      0,
      ordinalsAddress(account, 0).address,
    ),
  )
  await device.approving(() =>
    showStandardAddress(
      session,
      keys,
      'ordinals',
      'receive',
      1,
      ordinalsAddress(account, 1).address,
    ),
  )
  await device.approving(() =>
    showStandardAddress(
      session,
      keys,
      'payment',
      'receive',
      3,
      paymentAddress(account, 'receive', 3).address,
    ),
  )
  await expect(
    device.approving(() =>
      showStandardAddress(
        session,
        keys,
        'payment',
        'receive',
        3,
        paymentAddress(account, 'receive', 4).address,
      ),
    ),
  ).rejects.toThrow("Don't use this address")
})

describe('signing', () => {
  it('signs a payment with change in one pass', async () => {
    const change = paymentAddress(account, 'change', 0)
    const plan = buildBitcoinSend({
      spendable: [coinAt(paymentAddress(account, 'receive', 0), 50_000n, 1)],
      recipient,
      amount: 20_000n,
      feeRate: 2,
      changeAddress: change.address,
      network,
    })
    const psbt = withKeyOrigins(plan, keys.fingerprint, spendOf(change))
    const signatures = await device.approving(() =>
      signStandardPsbt(session, keys, psbt, ['payment']),
    )

    expect(finalizeWithSignatures(plan, signatures, network).txid).toBe(
      transactionIdOf(unsignedTransactionOf(plan.psbtBase64)),
    )
  })

  it('signs an inscription send from a later ordinals address in two passes, one per lane', async () => {
    const change = paymentAddress(account, 'change', 1)
    const plan = buildInscriptionSend({
      inscriptionUtxo: coinAt(ordinalsAddress(account, 2), 10_000n, 2, true),
      spendable: [coinAt(paymentAddress(account, 'receive', 1), 30_000n, 3)],
      recipient,
      feeRate: 2,
      changeAddress: change.address,
      network,
    })
    const psbt = withKeyOrigins(plan, keys.fingerprint, spendOf(change))
    const passes: StandardLane[] = []
    const signatures = await device.approving(() =>
      signStandardPsbt(session, keys, psbt, ['ordinals', 'payment'], (lane) => passes.push(lane)),
    )

    expect(passes).toEqual(['ordinals', 'payment'])
    expect(signatures.map((entry) => entry.inputIndex).sort()).toEqual([0, 1])
    expect(finalizeWithSignatures(plan, signatures, network).txid).toBe(
      transactionIdOf(unsignedTransactionOf(plan.psbtBase64)),
    )
  })
})

describe('signing for a site', () => {
  it.each([0, 1])('signs a legacy message with the key of ordinals address %i', async (index) => {
    const ordinals = ordinalsAddress(account, index)
    const signature = await device.approving(() =>
      signStandardMessage(session, keys, ordinals.path, 'Signed on a Ledger'),
    )

    expect(verifyLegacyMessage('Signed on a Ledger', signature, ordinals.publicKey)).toBe(true)
  })

  it("signs only the site PSBT's inputs Saffron marks, with signatures that verify", async () => {
    const inscribed = coinAt(ordinalsAddress(account, 0), 10_000n, 4, true)
    const coin = coinAt(paymentAddress(account, 'receive', 2), 40_000n, 5)
    const others = coinAt(paymentAddress(account, 'receive', 3), 20_000n, 6)
    const page = new Transaction({ allowUnknownOutputs: true })

    for (const input of [inscribed, coin, others]) {
      page.addInput({
        txid: input.txid,
        index: input.vout,
        witnessUtxo: { script: hex.decode(input.scriptPubKey), amount: input.value },
      })
    }
    page.addOutput({ script: parseAddress(recipient, network).scriptPubKey, amount: 10_000n })
    page.addOutput({ script: parseAddress(recipient, network).scriptPubKey, amount: 59_000n })

    // The third input is the device's key too, but not one Saffron's read has, so it stays unsigned.
    const site = readSitePsbt({ psbt: page.toPSBT(), toSign: null, coins: [inscribed, coin] })
    const signatures = await device.approving(() =>
      signStandardPsbt(
        session,
        keys,
        sitePsbtForDevice(site, new Map(), keys.fingerprint, network),
        ['ordinals', 'payment'],
      ),
    )
    const signed = signSitePsbtWithSignatures(site, new Map(), signatures, true, network)

    expect(signatures.map((entry) => entry.inputIndex).sort()).toEqual([0, 1])
    expect(Transaction.fromPSBT(signed.psbt).getInput(2).finalScriptWitness).toBeUndefined()
  })
})
