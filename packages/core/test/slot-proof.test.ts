import { base64 } from '@scure/base'
import { p2ms, p2tr, p2tr_pk, p2wsh, TAPROOT_UNSPENDABLE_KEY, Transaction } from '@scure/btc-signer'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  extendedPublicKeyAt,
  maximumSlotProofLength,
  mnemonicToSeed,
  networks,
  noSlotProofMessage,
  privateKeysAt,
  publicKeysAt,
  slotProofOf,
  slotProofRequest,
  verifySlotProof,
  withKeyVersions,
} from '../src'

const statement = {
  portal: 'https://portal.example',
  walletId: 'AAAAAAAAAAAAAAAAAAAAAA',
  author: 'BBBBBBBBBBBBBBBBBBBBBB',
  slot: 1,
}
const { regtest, mainnet } = networks
const options = { allowUnknownInputs: true, allowUnknownOutputs: true }

let seed: Uint8Array
let extendedKey: string
let otherExtendedKey: string
let key: Uint8Array
let cosignerKey: Uint8Array
let privateKey: Uint8Array

const account = (number: number) => `m/87'/1'/${number}'`

beforeAll(async () => {
  seed = await mnemonicToSeed(`${'zoo '.repeat(11)}wrong`, '')

  const tpub = (number: number) =>
    withKeyVersions(
      extendedPublicKeyAt(seed, account(number)),
      mainnet.extendedKeyVersions,
      regtest.extendedKeyVersions,
    )

  extendedKey = tpub(0)
  otherExtendedKey = tpub(1)
  ;[key, cosignerKey] = publicKeysAt(seed, [`${account(0)}/0/0`, `${account(1)}/0/0`]) as [
    Uint8Array,
    Uint8Array,
  ]
  privateKey = [...privateKeysAt(seed, [`${account(0)}/0/0`]).values()][0] as Uint8Array
})

// What the wallet's engine and then the member's own wallet do to the request.
function signed(
  scriptPubKey: Uint8Array,
  fill: Parameters<Transaction['updateInput']>[1],
  proved = statement,
): string {
  const transaction = Transaction.fromPSBT(
    base64.decode(slotProofRequest(proved, { scriptPubKey, lockTime: 0, sequence: 0xfffffffd })),
    options,
  )

  transaction.updateInput(0, fill)
  transaction.signIdx(privateKey, 0)

  return base64.encode(transaction.toPSBT())
}

function proves(psbt: string): boolean {
  const proof = slotProofOf(psbt, statement, extendedKey, regtest)

  expect(proof.length).toBeLessThan(maximumSlotProofLength)

  return verifySlotProof(statement, proof, extendedKey, regtest)
}

describe('slot proofs by PSBT', () => {
  it('proves a SegWit v0 key with its signature at receive index 0', () => {
    const payment = p2wsh(p2ms(2, [key, cosignerKey]))
    const psbt = signed(payment.script, { witnessScript: payment.witnessScript })

    expect(proves(psbt)).toBe(true)
    expect(verifySlotProof({ ...statement, slot: 2 }, psbt, extendedKey, regtest)).toBe(false)
    expect(verifySlotProof(statement, psbt, otherExtendedKey, regtest)).toBe(false)
  })

  it("proves a Taproot internal key on the key path, tweaked by the wallet's tree", () => {
    const payment = p2tr(key.subarray(1), { script: p2tr_pk(cosignerKey.subarray(1)).script })

    expect(
      proves(
        signed(payment.script, {
          tapInternalKey: payment.tapInternalKey,
          tapMerkleRoot: payment.tapMerkleRoot,
        }),
      ),
    ).toBe(true)
  })

  it('proves a Taproot key in a leaf', () => {
    const payment = p2tr(TAPROOT_UNSPENDABLE_KEY, [
      { script: p2tr_pk(key.subarray(1)).script },
      { script: p2tr_pk(cosignerKey.subarray(1)).script },
    ])

    expect(
      proves(
        signed(payment.script, {
          tapInternalKey: payment.tapInternalKey,
          tapLeafScript: payment.tapLeafScript ?? [],
        }),
      ),
    ).toBe(true)
  })

  it("refuses a PSBT without the slot key's signature over this statement", () => {
    const payment = p2wsh(p2ms(2, [key, cosignerKey]))
    const unsigned = slotProofRequest(statement, {
      scriptPubKey: payment.script,
      lockTime: 0,
      sequence: 0,
    })
    const otherWallet = signed(
      payment.script,
      { witnessScript: payment.witnessScript },
      { ...statement, walletId: 'CCCCCCCCCCCCCCCCCCCCCC' },
    )
    const otherPortal = signed(
      payment.script,
      { witnessScript: payment.witnessScript },
      { ...statement, portal: 'https://other.example' },
    )

    expect(() => slotProofOf(unsigned, statement, extendedKey, regtest)).toThrow(noSlotProofMessage)
    expect(() => slotProofOf(otherWallet, statement, extendedKey, regtest)).toThrow(
      noSlotProofMessage,
    )
    expect(() => slotProofOf(otherPortal, statement, extendedKey, regtest)).toThrow(
      noSlotProofMessage,
    )
    expect(verifySlotProof(statement, 'not a psbt', extendedKey, regtest)).toBe(false)
  })

  it('refuses a signature from a transaction that spends a real coin', () => {
    const payment = p2wsh(p2ms(2, [key, cosignerKey]))
    const transaction = new Transaction(options)

    transaction.addInput({
      txid: new Uint8Array(32).fill(7),
      index: 0,
      witnessUtxo: { script: payment.script, amount: 0n },
      witnessScript: payment.witnessScript,
    })
    transaction.addOutput({ script: new Uint8Array([0x6a]), amount: 0n })
    transaction.signIdx(privateKey, 0)

    expect(() =>
      slotProofOf(base64.encode(transaction.toPSBT()), statement, extendedKey, regtest),
    ).toThrow(noSlotProofMessage)
  })
})
