import { base64, hex } from '@scure/base'
import { Script, SigHash, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import {
  type InputSignature,
  outpointOf,
  type PreviousOutput,
  parseAddress,
  readSitePsbt,
  signSitePsbt,
  signSitePsbtWithSignatures,
  sitePsbtForDevice,
  type WalletUtxo,
} from '../src'
import { external, keys, network, privateKeys, signableUtxo, walletUtxo } from './wallet-fixtures'

const fingerprint = '73c5da0a'
const inscribed = walletUtxo(1, keys.ordinals, 10_000n)
const payment = signableUtxo(2, keys.receive, 50_000n)
const foreign = signableUtxo(3, keys.secondReceive, 20_000n)
const foreignCoin = new Map<string, PreviousOutput>([
  [
    outpointOf(foreign),
    { value: foreign.value, scriptPubKey: foreign.scriptPubKey, inscriptions: [] },
  ],
])

function input(coin: WalletUtxo, fields: Record<string, unknown> = {}) {
  return {
    txid: coin.txid,
    index: coin.vout,
    witnessUtxo: { script: hex.decode(coin.scriptPubKey), amount: coin.value },
    ...fields,
  }
}

function pay(transaction: Transaction, address: string, value: bigint): void {
  transaction.addOutput({ script: parseAddress(address, network).scriptPubKey, amount: value })
}

// Another's coin, marked as if it were the device's own key, and a change output that claims to be.
function spendPsbt(): Uint8Array {
  const transaction = new Transaction({ allowUnknownOutputs: true })
  const lure = [[hex.decode(keys.secondReceive.publicKey), { fingerprint: 0x73c5da0a, path: [0] }]]

  transaction.addInput(input(inscribed))
  transaction.addInput(input(payment))
  transaction.addInput(input(foreign, { bip32Derivation: lure }))
  pay(transaction, external.taproot, 10_000n)
  pay(transaction, external.segwit, 69_000n)
  transaction.updateOutput(1, { bip32Derivation: lure } as never)
  transaction.addOutput({
    script: Script.encode(['RETURN', new Uint8Array([1, 2, 3])]),
    amount: 0n,
  })

  return transaction.toPSBT()
}

function listingPsbt(sighashType: number = SigHash.SINGLE_ANYONECANPAY): Uint8Array {
  const transaction = new Transaction({ allowUnknownOutputs: true })

  transaction.addInput(input(inscribed, { sighashType }))
  pay(transaction, keys.receive.address, 50_000n)

  return transaction.toPSBT()
}

function privateKeyFor(publicKey: Uint8Array): Uint8Array {
  const wanted = hex.encode(publicKey)

  for (const [compressed, privateKey] of privateKeys) {
    if (compressed === wanted || compressed.slice(2) === wanted) return privateKey
  }

  throw new Error(`No fixture key for ${wanted}`)
}

// A software device: it signs each input its key origins mark as its own, with the input's sighash.
function signLikeDevice(psbtBase64: string): InputSignature[] {
  const psbt = Transaction.fromPSBT(base64.decode(psbtBase64))
  const signatures: InputSignature[] = []

  for (let inputIndex = 0; inputIndex < psbt.inputsLength; inputIndex++) {
    const { bip32Derivation, tapBip32Derivation, sighashType, witnessUtxo } =
      psbt.getInput(inputIndex)
    const key = bip32Derivation?.[0]?.[0] ?? tapBip32Derivation?.[0]?.[0]

    if (!key) continue

    psbt.signIdx(privateKeyFor(key), inputIndex, [sighashType ?? SigHash.DEFAULT])

    const signed = psbt.getInput(inputIndex)

    signatures.push(
      signed.tapKeySig
        ? {
            inputIndex,
            publicKey: hex.encode(witnessUtxo?.script.subarray(2) ?? new Uint8Array()),
            signature: hex.encode(signed.tapKeySig),
          }
        : {
            inputIndex,
            publicKey: hex.encode(key),
            signature: hex.encode(signed.partialSig?.[0]?.[1] ?? new Uint8Array()),
          },
    )
  }

  return signatures
}

describe('a site PSBT for a hardware signer', () => {
  it('marks only the inputs Saffron signs, and takes every other key origin off', () => {
    const site = readSitePsbt({ psbt: spendPsbt(), toSign: null, coins: [inscribed, payment] })
    const device = Transaction.fromPSBT(
      base64.decode(sitePsbtForDevice(site, foreignCoin, fingerprint, network)),
    )

    expect(device.getInput(0).tapBip32Derivation).toHaveLength(1)
    expect(device.getInput(1).bip32Derivation).toEqual([
      [hex.decode(keys.receive.publicKey), { fingerprint: 0x73c5da0a, path: expect.any(Array) }],
    ])
    expect(device.getInput(2).bip32Derivation).toBeUndefined()
    expect(device.getOutput(1).bip32Derivation).toBeUndefined()
    expect(device.unsignedTx).toEqual(Transaction.fromPSBT(site.psbt).unsignedTx)
  })

  it('refuses a PSBT with an input that carries no coin', () => {
    const transaction = Transaction.fromPSBT(listingPsbt())

    transaction.addInput({ txid: foreign.txid, index: foreign.vout })

    const site = readSitePsbt({ psbt: transaction.toPSBT(), toSign: null, coins: [inscribed] })

    expect(() => sitePsbtForDevice(site, new Map(), fingerprint, network)).toThrow(
      "A Ledger needs every input's coin, and input 1 of this PSBT doesn't carry its coin.",
    )
  })
})

describe('signing with a device’s signatures', () => {
  it('completes the transaction a software signer would, from signatures that verify', () => {
    const site = readSitePsbt({ psbt: spendPsbt(), toSign: null, coins: [inscribed, payment] })
    const signatures = signLikeDevice(sitePsbtForDevice(site, foreignCoin, fingerprint, network))
    const signed = signSitePsbtWithSignatures(site, foreignCoin, signatures, true, network)
    const software = signSitePsbt(site, foreignCoin, privateKeys, true, network)

    expect(signatures.map(({ inputIndex }) => inputIndex)).toEqual([0, 1])
    const transaction = Transaction.fromPSBT(signed)
    expect(transaction.isFinal).toBe(false) // the other's input isn't signed yet
    expect(transaction.id).toBe(Transaction.fromPSBT(software).id)
    expect(transaction.getInput(1).finalScriptWitness).toHaveLength(2)
  })

  it.each([SigHash.SINGLE_ANYONECANPAY, SigHash.NONE])(
    'verifies a device signature with sighash %i',
    (sighash) => {
      const site = readSitePsbt({ psbt: listingPsbt(sighash), toSign: null, coins: [inscribed] })
      const signatures = signLikeDevice(sitePsbtForDevice(site, new Map(), fingerprint, network))
      const signed = signSitePsbtWithSignatures(site, new Map(), signatures, true, network)
      const [witness] = Transaction.fromPSBT(signed).getInput(0).finalScriptWitness ?? []

      expect(witness).toHaveLength(65)
      expect(witness?.at(-1)).toBe(sighash)
    },
  )

  it('refuses a missing signature, an extra one, or one that doesn’t verify', () => {
    const site = readSitePsbt({ psbt: spendPsbt(), toSign: null, coins: [inscribed, payment] })
    const [ordinals, segwit] = signLikeDevice(
      sitePsbtForDevice(site, foreignCoin, fingerprint, network),
    ) as [InputSignature, InputSignature]
    const sign = (signatures: InputSignature[]) => () =>
      signSitePsbtWithSignatures(site, foreignCoin, signatures, true, network)
    const flipped = `${segwit.signature.slice(0, 20)}${segwit.signature.at(20) === '0' ? '1' : '0'}${segwit.signature.slice(21)}`

    expect(sign([ordinals])).toThrow('The signatures are for other inputs than Saffron signs')
    expect(sign([ordinals, segwit, { ...segwit, inputIndex: 2 }])).toThrow(
      'The signatures are for other inputs than Saffron signs',
    )
    expect(sign([ordinals, { ...segwit, signature: flipped }])).toThrow("doesn't verify")
    expect(sign([ordinals, { ...segwit, inputIndex: 0 }, segwit])).toThrow(
      'One input has two signatures',
    )
  })

  it('refuses a signature with another sighash than Saffron chose', () => {
    const site = readSitePsbt({ psbt: listingPsbt(), toSign: null, coins: [inscribed] })
    const device = Transaction.fromPSBT(
      base64.decode(sitePsbtForDevice(site, new Map(), fingerprint, network)),
    )

    device.updateInput(0, { sighashType: SigHash.ALL }, true)

    const signatures = signLikeDevice(base64.encode(device.toPSBT()))

    expect(() => signSitePsbtWithSignatures(site, new Map(), signatures, true, network)).toThrow(
      "doesn't verify",
    )
  })
})
