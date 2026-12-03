import { schnorr } from '@noble/curves/secp256k1.js'
import { hex } from '@scure/base'
import {
  Address,
  OutScript,
  p2tr,
  Script,
  SigHash,
  TAPROOT_UNSPENDABLE_KEY,
  Transaction,
} from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import {
  backupCommit,
  backupInscriptionTxid,
  backupLookupTag,
  backupReveal,
  networks,
  newRevealKey,
  readBackupInscription,
} from '../src'
import { decodeByteStrings, encodeByteStrings } from '../src/inscriptions/byte-strings'
import { envelopeOf, envelopeScript } from '../src/inscriptions/envelope'

const network = networks.regtest
const text = `QklQMTM4${'A'.repeat(1_500)}`
const tags = [backupLookupTag(schnorr.getPublicKey(newRevealKey())), 'ab'.repeat(32)]
const options = { allowUnknownInputs: true, allowUnknownOutputs: true }
const burned = { script: p2tr(TAPROOT_UNSPENDABLE_KEY).script, amount: 330n }

function commitCoin(amount: bigint) {
  return { txid: hex.encode(newRevealKey()), vout: 1, amount }
}

describe('backup inscriptions', () => {
  it('reveals the backup and its tags to the unspendable key, signed by the reveal key', () => {
    const revealKey = newRevealKey()
    const source = { revealKey, text, tags, network }
    const commit = backupCommit(source, 2)
    const coin = commitCoin(commit.amount)
    const reveal = backupReveal(source, coin)
    const transaction = Transaction.fromRaw(hex.decode(reveal.hex), options)
    const [signature, leaf] = transaction.getInput(0).finalScriptWitness ?? []

    expect(commit.address).toMatch(/^bcrt1p/)
    expect(readBackupInscription(reveal.hex)).toEqual({ text, tags })
    expect(backupInscriptionTxid(reveal.inscriptionId)).toBe(transaction.id)
    expect(transaction.getOutput(0)).toMatchObject(burned)
    expect(Number(commit.amount - burned.amount)).toBe(Math.ceil(transaction.vsize * 2))

    if (!signature || !leaf) throw new Error('The reveal has no witness')

    expect(envelopeOf(leaf)?.inscription.metaprotocol).toBe('saffron')

    const commitScript = OutScript.encode(Address(network.addressFormat).decode(commit.address))
    const sighash = new Transaction({ version: 2, ...options })

    sighash.addInput({
      txid: coin.txid,
      index: coin.vout,
      sequence: 0xfffffffd,
      witnessUtxo: { script: commitScript, amount: coin.amount },
    })
    sighash.addOutput(burned)

    const hash = sighash.preimageWitnessV1(
      0,
      [commitScript],
      SigHash.DEFAULT,
      [coin.amount],
      undefined,
      leaf,
      0xc0,
    )

    expect(schnorr.verify(signature, hash, schnorr.getPublicKey(revealKey))).toBe(true)
  })

  it("pays exactly the reveal's fee at a fractional rate, never a sat more", () => {
    // A 670-vbyte reveal at 1.1 sat/vB, where 670 × 1.1 is 737.0000000000001 in floating point.
    const source = {
      revealKey: newRevealKey(),
      text: `QklQMTM4${'A'.repeat(2_025)}`,
      tags,
      network,
    }

    expect(backupCommit(source, 1).amount - burned.amount).toBe(670n)
    expect(backupCommit(source, 1.1).amount - burned.amount).toBe(737n)
  })

  it('reads no other transaction as a backup', () => {
    const revealKey = newRevealKey()
    const other = envelopeScript(schnorr.getPublicKey(revealKey), {
      contentType: 'text/plain;charset=utf-8',
      metaprotocol: 'brc-20',
      metadata: encodeByteStrings([]),
      body: new TextEncoder().encode(text),
    })

    expect(readBackupInscription('00')).toBeNull()
    expect(envelopeOf(other)?.inscription.metaprotocol).toBe('brc-20')
    expect(envelopeOf(Script.encode(['RETURN']))).toBeNull()
  })

  it('names the reveal transaction only for an inscription in its first input', () => {
    expect(backupInscriptionTxid(`${'ab'.repeat(32)}i0`)).toBe('ab'.repeat(32))
    expect(backupInscriptionTxid(`${'ab'.repeat(32)}i1`)).toBeNull()
  })
})

describe('metadata byte strings', () => {
  it('reads back what it writes, at every header width', () => {
    for (const count of [0, 1, 23, 24, 300]) {
      const items = Array.from({ length: count }, (_, index) => new Uint8Array(index % 30))

      expect(decodeByteStrings(encodeByteStrings(items))).toEqual(items)
    }
  })

  it('refuses longer headers than needed, other types and trailing bytes', () => {
    expect(decodeByteStrings(Uint8Array.of(0x98, 0x01, 0x40))).toBeNull()
    expect(decodeByteStrings(Uint8Array.of(0xa0))).toBeNull()
    expect(decodeByteStrings(Uint8Array.of(0x80, 0x00))).toBeNull()
    expect(decodeByteStrings(Uint8Array.of(0x81, 0x42, 0x01))).toBeNull()
  })
})
