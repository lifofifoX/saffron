import { base64, hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import {
  AssetAtRiskError,
  buildBitcoinSend,
  buildInscriptionSend,
  InsufficientFundsError,
  InvalidAddressError,
  inputsLeaving,
  maximumSend,
  outpointOf,
  parseAddress,
  type TransactionPlan,
  type WalletUtxo,
} from '../src'
import { external, inscriptionId, keySpend, keys, network, walletUtxo } from './wallet-fixtures'

function decodePsbt(plan: TransactionPlan): Transaction {
  return Transaction.fromPSBT(base64.decode(plan.psbtBase64))
}

function sendBitcoin(
  spendable: WalletUtxo[],
  amount: bigint | 'max',
  recipient = external.taproot,
) {
  return buildBitcoinSend({
    spendable,
    recipient,
    amount,
    feeRate: 2,
    changeAddress: keys.change.address,
    network,
  })
}

describe('buildBitcoinSend', () => {
  const spendable = [walletUtxo(1, keys.receive, 100_000n), walletUtxo(2, keys.change, 30_000n)]

  it('pays the recipient first and sends change last', () => {
    const plan = sendBitcoin(spendable, 50_000n)

    expect(plan.inputs.map(outpointOf)).toEqual([outpointOf(walletUtxo(1, keys.receive, 0n))])
    expect(plan.outputs).toEqual([
      { address: external.taproot, value: 50_000n, kind: 'recipient' },
      { address: keys.change.address, value: 49_694n, kind: 'change' },
    ])
    expect(plan).toMatchObject({
      network: 'regtest',
      fee: 306n,
      feeRate: 2,
      virtualSize: 153,
      warnings: [],
    })
  })

  it('encodes an unsigned PSBT with RBF signalled on every input', () => {
    const plan = sendBitcoin(spendable, 120_000n)
    const transaction = decodePsbt(plan)

    expect(transaction.inputsLength).toBe(2)

    for (let inputIndex = 0; inputIndex < transaction.inputsLength; inputIndex += 1) {
      const input = transaction.getInput(inputIndex)

      expect(input.sequence).toBe(0xfffffffd)
      expect(input.witnessUtxo?.amount).toBe(plan.inputs[inputIndex]?.value)
    }

    expect(transaction.getOutput(0)).toMatchObject({
      amount: 120_000n,
      script: parseAddress(external.taproot, network).scriptPubKey,
    })
    expect(transaction.isFinal).toBe(false)
  })

  it('spends everything to the recipient with max', () => {
    const plan = sendBitcoin(spendable, 'max')

    expect(plan.inputs).toHaveLength(2)
    expect(plan.outputs).toEqual([
      { address: external.taproot, value: 129_620n, kind: 'recipient' },
    ])
    expect(plan.fee).toBe(380n)
  })

  it('spends each outpoint once with max, even when it is listed twice', () => {
    const plan = sendBitcoin([...spendable, walletUtxo(1, keys.receive, 100_000n)], 'max')

    expect(plan.inputs).toHaveLength(2)
    expect(plan.outputs[0]?.value).toBe(129_620n)
  })

  it('says what max would pay before a plan is built, at any rate', () => {
    const recipient = parseAddress(external.taproot, network)

    expect(maximumSend(spendable, recipient, 2)).toEqual({
      output: { address: external.taproot, value: 129_620n, kind: 'recipient' },
      virtualSize: 190,
    })
    expect(maximumSend(spendable, recipient, 10).output.value).toBe(128_100n)
    expect(() => maximumSend(spendable, recipient, 700)).toThrow(InsufficientFundsError)
  })

  it('names the inputs with SATS that leave the wallet, to another address or to the fee', () => {
    const plan = sendBitcoin(spendable, 50_000n)
    const [first, second] = spendable

    if (!first || !second) throw new Error('Two coins are needed')

    // The first coin pays the recipient, its own change and the fee.
    expect([...inputsLeaving(plan, new Set())]).toEqual([0])
    expect([...inputsLeaving(plan, new Set([0]))]).toEqual([0])

    const returned = sendBitcoin([second, first], 'max', keys.receive.address)
    const whole = { ...returned, outputs: [{ ...returned.outputs[0], value: second.value }] }

    // The first goes whole to an address of the wallet's, and the second pays the fee.
    expect([...inputsLeaving(whole as TransactionPlan, new Set([0]))]).toEqual([1])
  })

  it('fails max when nothing is spendable', () => {
    expect(() => sendBitcoin([], 'max')).toThrow(InsufficientFundsError)
  })

  it('rejects invalid and wrong-network recipients', () => {
    expect(() => sendBitcoin(spendable, 10_000n, 'bc1 garbage')).toThrow(InvalidAddressError)
    expect(() =>
      sendBitcoin(spendable, 10_000n, 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'),
    ).toThrow(InvalidAddressError)
  })

  it('rejects amounts below the dust limit of the recipient address type', () => {
    expect(() => sendBitcoin(spendable, 329n)).toThrow(
      'Amount must be at least 330 SATS for a p2tr address',
    )
    expect(sendBitcoin(spendable, 330n).outputs[0]?.value).toBe(330n)
    expect(() => sendBitcoin(spendable, 545n, keys.legacy.address)).toThrow(RangeError)
    expect(sendBitcoin(spendable, 546n, keys.legacy.address).outputs[0]?.value).toBe(546n)
  })

  it('throws when the funds do not cover the amount and fee', () => {
    expect(() => sendBitcoin(spendable, 130_000n)).toThrow(InsufficientFundsError)
  })

  it('warns when an inscription on a payment UTXO would be burned', () => {
    const inscribed = walletUtxo(3, keys.receive, 10_000n, { inscriptions: [inscriptionId(3)] })
    const plan = sendBitcoin([walletUtxo(1, keys.receive, 100_000n), inscribed], 'max')

    expect(plan.warnings).toMatchObject([
      { inputIndex: 1, outcome: 'burned-as-fee', severity: 'warn' },
    ])
  })

  it('blocks a send that would burn an inscription on the ordinals address', () => {
    const inscribed = walletUtxo(3, keys.ordinals, 10_000n, { inscriptions: [inscriptionId(3)] })

    expect(() => sendBitcoin([walletUtxo(1, keys.receive, 100_000n), inscribed], 'max')).toThrow(
      AssetAtRiskError,
    )
  })

  it('requires the previous transaction to spend p2pkh', () => {
    expect(() => sendBitcoin([walletUtxo(1, keys.legacy, 100_000n)], 10_000n)).toThrow(
      'needs its previous transaction',
    )
  })

  it('rejects a UTXO whose scriptPubKey does not match its public key', () => {
    const mismatched = walletUtxo(1, keys.receive, 100_000n, {
      spend: { ...keySpend(keys.receive), publicKey: keys.change.publicKey },
    })

    expect(() => sendBitcoin([mismatched], 10_000n)).toThrow('does not match its public key')
  })

  it('rejects a change address from another network', () => {
    expect(() =>
      buildBitcoinSend({
        spendable,
        recipient: external.taproot,
        amount: 10_000n,
        feeRate: 2,
        changeAddress: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
        network,
      }),
    ).toThrow(InvalidAddressError)
  })
})

describe('buildInscriptionSend', () => {
  const inscriptionUtxo = walletUtxo(10, keys.ordinals, 10_000n, {
    vout: 2,
    inscriptions: [inscriptionId(10), inscriptionId(11)],
  })

  function sendInscription(spendable: WalletUtxo[]) {
    return buildInscriptionSend({
      inscriptionUtxo,
      spendable,
      recipient: external.taproot,
      feeRate: 3,
      changeAddress: keys.change.address,
      network,
    })
  }

  it('keeps every coin of the transaction it replaces, with the inscription first', () => {
    const fee = walletUtxo(1, keys.receive, 50_000n)
    const plan = buildInscriptionSend({
      inscriptionUtxo,
      spendable: [walletUtxo(2, keys.receive, 80_000n)],
      keptInputs: [fee, inscriptionUtxo],
      recipient: external.taproot,
      feeRate: 3,
      changeAddress: keys.change.address,
      network,
    })

    expect(plan.inputs.map(outpointOf)).toEqual([outpointOf(inscriptionUtxo), outpointOf(fee)])
  })

  it('moves the inscription from input 0 to output 0 with its postage', () => {
    const plan = sendInscription([walletUtxo(1, keys.receive, 50_000n)])

    expect(plan.inputs.map(outpointOf)).toEqual([
      outpointOf(inscriptionUtxo),
      outpointOf(walletUtxo(1, keys.receive, 0n)),
    ])
    expect(plan.outputs).toEqual([
      { address: external.taproot, value: 10_000n, kind: 'inscription' },
      { address: keys.change.address, value: 49_370n, kind: 'change' },
    ])
    expect(plan).toMatchObject({ fee: 630n, virtualSize: 210, warnings: [] })
  })

  it('puts the taproot internal key on the inscription input', () => {
    const input = decodePsbt(sendInscription([walletUtxo(1, keys.receive, 50_000n)])).getInput(0)

    expect(hex.encode(input.tapInternalKey ?? new Uint8Array())).toBe(
      keys.ordinals.publicKey.slice(2),
    )
    expect(input.index).toBe(2)
  })

  it('never funds the fee from the inscription UTXO itself', () => {
    expect(() => sendInscription([inscriptionUtxo])).toThrow(InsufficientFundsError)

    const plan = sendInscription([inscriptionUtxo, walletUtxo(1, keys.receive, 50_000n)])

    expect(plan.inputs.map(outpointOf)).toEqual([
      outpointOf(inscriptionUtxo),
      outpointOf(walletUtxo(1, keys.receive, 0n)),
    ])
  })

  it('pays the fee from several payment UTXOs when needed', () => {
    const plan = sendInscription([
      walletUtxo(1, keys.receive, 400n),
      walletUtxo(2, keys.change, 500n),
    ])

    expect(plan.inputs).toHaveLength(3)
    expect(plan.outputs).toHaveLength(1)
    expect(plan.outputs[0]?.value).toBe(10_000n)
  })

  it('refuses an inscription output below the dust limit of the recipient address type', () => {
    const legacyRecipient = keys.legacy.address
    const small = walletUtxo(10, keys.ordinals, 330n, { inscriptions: [inscriptionId(10)] })
    const send = (recipient: string) =>
      buildInscriptionSend({
        inscriptionUtxo: small,
        spendable: [walletUtxo(1, keys.receive, 50_000n)],
        recipient,
        feeRate: 3,
        changeAddress: keys.change.address,
        network,
      })

    expect(() => send(legacyRecipient)).toThrow('below the 546 SATS a p2pkh address needs')
    expect(send(external.taproot).outputs[0]?.value).toBe(330n)
  })

  it('refuses a UTXO without inscriptions', () => {
    expect(() =>
      buildInscriptionSend({
        inscriptionUtxo: walletUtxo(10, keys.ordinals, 10_000n),
        spendable: [walletUtxo(1, keys.receive, 50_000n)],
        recipient: external.taproot,
        feeRate: 3,
        changeAddress: keys.change.address,
        network,
      }),
    ).toThrow('has no inscriptions')
  })
})
