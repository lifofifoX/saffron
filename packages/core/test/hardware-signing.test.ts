import { base64, hex } from '@scure/base'
import { HDKey } from '@scure/bip32'
import { mnemonicToSeedSync } from '@scure/bip39'
import { SigHash, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import {
  buildBitcoinSend,
  finalizeWithSignatures,
  hardwareScriptTypesMessage,
  type InputSignature,
  networks,
  signPlan,
  type TransactionPlan,
  toXOnlyPublicKey,
  withKeyOrigins,
  withKeyVersions,
} from '../src'
import {
  external,
  keySpend,
  keys,
  network,
  privateKeys,
  signableUtxo,
  walletUtxo,
} from './wallet-fixtures'

const fingerprint = '73c5da0a'
const root = HDKey.fromMasterSeed(
  mnemonicToSeedSync(
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  ),
)

function sendWithChange(): TransactionPlan {
  return buildBitcoinSend({
    spendable: [signableUtxo(1, keys.receive, 40_000n), walletUtxo(2, keys.ordinals, 30_000n)],
    recipient: external.segwit,
    amount: 60_000n,
    feeRate: 1,
    changeAddress: keys.change.address,
    network,
  })
}

// The same coins paid elsewhere, so its sighashes are another transaction's.
function sendElsewhere(plan: TransactionPlan): TransactionPlan {
  return buildBitcoinSend({
    spendable: plan.inputs,
    recipient: external.taproot,
    amount: 60_000n,
    feeRate: 1,
    changeAddress: keys.change.address,
    network,
  })
}

function deviceSignatures(
  plan: TransactionPlan,
  sighash: number = SigHash.DEFAULT,
): InputSignature[] {
  const psbt = Transaction.fromPSBT(base64.decode(plan.psbtBase64))

  return plan.inputs.map((utxo, inputIndex) => {
    if (utxo.spend.kind !== 'key') throw new Error('Expected a key spend')

    const privateKey = privateKeys.get(utxo.spend.publicKey)

    if (!privateKey) throw new Error('No fixture key')

    if (sighash === SigHash.DEFAULT) {
      psbt.signIdx(privateKey, inputIndex)
    } else {
      psbt.updateInput(inputIndex, { sighashType: sighash })
      psbt.signIdx(privateKey, inputIndex, [sighash])
    }

    const input = psbt.getInput(inputIndex)

    if (input.tapKeySig) {
      return {
        inputIndex,
        publicKey: utxo.scriptPubKey.slice(4),
        signature: hex.encode(input.tapKeySig),
      }
    }

    const [entry] = input.partialSig ?? []

    if (!entry) throw new Error('No signature')

    return { inputIndex, publicKey: hex.encode(entry[0]), signature: hex.encode(entry[1]) }
  })
}

describe('withKeyVersions', () => {
  it('writes an account key as tpub and reads it back as the same xpub', () => {
    const xpub = root.derive("m/84'/1'/0'").publicExtendedKey
    const tpub = withKeyVersions(
      xpub,
      networks.mainnet.extendedKeyVersions,
      networks.regtest.extendedKeyVersions,
    )

    expect(tpub.startsWith('tpub')).toBe(true)
    expect(
      withKeyVersions(
        tpub,
        networks.regtest.extendedKeyVersions,
        networks.mainnet.extendedKeyVersions,
      ),
    ).toBe(xpub)
  })

  it('refuses a private key', () => {
    expect(() =>
      withKeyVersions(
        root.derive("m/84'/1'/0'").privateExtendedKey,
        networks.mainnet.extendedKeyVersions,
        networks.regtest.extendedKeyVersions,
      ),
    ).toThrow('Expected an extended public key')
  })
})

describe('withKeyOrigins', () => {
  it('marks each input and the change with the fingerprint and path of its key', () => {
    const plan = sendWithChange()
    const psbt = Transaction.fromPSBT(
      base64.decode(withKeyOrigins(plan, fingerprint, keySpend(keys.change))),
    )
    const derivation = (path: string) => ({ fingerprint: 0x73c5da0a, path: bip32(path) })

    expect(psbt.getInput(0).bip32Derivation).toEqual([
      [hex.decode(keys.receive.publicKey), derivation(keys.receive.path)],
    ])
    expect(psbt.getInput(1).tapBip32Derivation).toEqual([
      [
        toXOnlyPublicKey(hex.decode(keys.ordinals.publicKey)),
        { hashes: [], der: derivation(keys.ordinals.path) },
      ],
    ])
    expect(psbt.getOutput(0).bip32Derivation).toBeUndefined()
    expect(psbt.getOutput(1).bip32Derivation).toEqual([
      [hex.decode(keys.change.publicKey), derivation(keys.change.path)],
    ])
  })

  it('refuses change that pays another key, and coins a Ledger wallet never holds', () => {
    const plan = sendWithChange()
    const nested = buildBitcoinSend({
      spendable: [signableUtxo(3, keys.nested, 40_000n)],
      recipient: external.segwit,
      amount: 'max',
      feeRate: 1,
      changeAddress: keys.change.address,
      network,
    })

    expect(() => withKeyOrigins(plan, fingerprint, keySpend(keys.secondReceive))).toThrow(
      "The change output doesn't pay its key",
    )
    expect(() => withKeyOrigins(plan, fingerprint, null)).toThrow('The change output needs its key')
    expect(() => withKeyOrigins(nested, fingerprint, null)).toThrow(hardwareScriptTypesMessage)
    expect(() => withKeyOrigins(plan, '73C5DA0A', keySpend(keys.change))).toThrow(
      'Invalid fingerprint',
    )
  })
})

describe('finalizeWithSignatures', () => {
  it('finalizes the same transaction the wallet would sign itself', () => {
    const plan = sendWithChange()
    const signed = finalizeWithSignatures(plan, deviceSignatures(plan), network)

    expect(signed.txid).toBe(signPlan(plan, privateKeys, network).txid)
    expect(Transaction.fromRaw(hex.decode(signed.transactionHex)).vsize).toBeLessThanOrEqual(
      plan.virtualSize,
    )
  })

  it('refuses signatures that leave part of the transaction open to change', () => {
    const plan = sendWithChange()

    expect(() =>
      finalizeWithSignatures(plan, deviceSignatures(plan, SigHash.NONE), network),
    ).toThrow("doesn't verify")
    expect(() =>
      finalizeWithSignatures(plan, deviceSignatures(plan, SigHash.ALL_ANYONECANPAY), network),
    ).toThrow("doesn't verify")
  })

  it('refuses a signature over another transaction, from another key, or for a missing input', () => {
    const plan = sendWithChange()
    const [first, second] = deviceSignatures(plan)

    if (!first || !second) throw new Error('Expected two signatures')

    expect(() =>
      finalizeWithSignatures(plan, deviceSignatures(sendElsewhere(plan)), network),
    ).toThrow("doesn't verify")
    expect(() =>
      finalizeWithSignatures(
        plan,
        [{ ...first, publicKey: keys.secondReceive.publicKey }, second],
        network,
      ),
    ).toThrow("doesn't verify")
    expect(() => finalizeWithSignatures(plan, [first], network)).toThrow(
      'Every input needs one signature',
    )
    expect(() => finalizeWithSignatures(plan, [first, first, second], network)).toThrow(
      'One input has two signatures',
    )
  })

  it('refuses a Taproot signature with another sighash, over another transaction, or by the internal key', () => {
    const plan = sendWithChange()
    const signatures = deviceSignatures(plan)
    const taproot = plan.inputs.findIndex(
      (utxo) => utxo.spend.kind === 'key' && utxo.spend.scriptType === 'p2tr',
    )
    const spend = plan.inputs[taproot]?.spend
    const signed = signatures[taproot]

    if (spend?.kind !== 'key' || !signed) throw new Error('Expected a Taproot input')

    const internalKey = hex.encode(toXOnlyPublicKey(hex.decode(spend.publicKey)))
    const badSignatures = [
      deviceSignatures(plan, SigHash.NONE)[taproot],
      deviceSignatures(sendElsewhere(plan))[taproot],
      { ...signed, publicKey: internalKey },
    ]

    for (const bad of badSignatures) {
      if (!bad) throw new Error('Expected a signature')

      const withBad = signatures.map((entry) => (entry.inputIndex === taproot ? bad : entry))

      expect(() => finalizeWithSignatures(plan, withBad, network)).toThrow("doesn't verify")
    }
  })
})

function bip32(path: string): number[] {
  return path
    .slice(2)
    .split('/')
    .map((step) => (step.endsWith("'") ? Number(step.slice(0, -1)) + 2 ** 31 : Number(step)))
}
