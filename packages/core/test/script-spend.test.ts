import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js'
import { base64, hex } from '@scure/base'
import { p2tr, p2tr_pk, Transaction } from '@scure/btc-signer'
import { taprootTweakPubkey } from '@scure/btc-signer/utils.js'
import { describe, expect, it } from 'vitest'
import {
  buildBitcoinSend,
  checkPreviousTransactions,
  outpointOf,
  type ScriptPath,
  scriptPlanTxid,
  signPlan,
  signScriptHashes,
  type TransactionPlan,
  type WalletUtxo,
} from '../src'
import { external, keys, network, signableUtxo, walletUtxo } from './wallet-fixtures'

const signer = keys.secondReceive
const leafKey = hex.decode(signer.publicKey).slice(1)
const tree = p2tr(
  hex.decode(keys.ordinals.publicKey).slice(1),
  { script: p2tr_pk(leafKey).script },
  undefined,
  true,
)
const relativeLock: ScriptPath = {
  sequence: 10,
  lockTime: 0,
  older: 10,
  after: null,
  inputWeight: 400,
}

function scriptUtxo(id: number, path: ScriptPath): WalletUtxo {
  return walletUtxo(id, keys.receive, 50_000n, {
    scriptPubKey: hex.encode(tree.script),
    confirmations: 10,
    spend: {
      kind: 'script',
      outputType: 'p2tr',
      walletId: 'vault',
      chain: 'receive',
      index: 1,
      path,
    },
  })
}

function sendAll(inputs: WalletUtxo[]): TransactionPlan {
  return buildBitcoinSend({
    spendable: inputs,
    recipient: external.taproot,
    amount: 'max',
    feeRate: 1,
    changeAddress: keys.change.address,
    network,
  })
}

// What the engine adds for the leaf path: the internal key, merkle root and the leaf.
function withLeaf(plan: TransactionPlan, change?: (transaction: Transaction) => void): string {
  const transaction = Transaction.fromPSBT(base64.decode(plan.psbtBase64))

  if (!tree.tapLeafScript) throw new Error('The tree has no leaf')

  transaction.updateInput(0, {
    tapInternalKey: tree.tapInternalKey,
    tapMerkleRoot: tree.tapMerkleRoot,
    tapLeafScript: tree.tapLeafScript,
  })
  change?.(transaction)

  return base64.encode(transaction.toPSBT(0))
}

describe('miniscript spends', () => {
  it("builds the skeleton with the path's sequence and lock time, and no script fields", () => {
    const plan = sendAll([scriptUtxo(1, { ...relativeLock, lockTime: 300 })])
    const transaction = Transaction.fromPSBT(base64.decode(plan.psbtBase64))
    const input = transaction.getInput(0)

    expect(transaction.version).toBe(2)
    expect(transaction.lockTime).toBe(300)
    expect(input.sequence).toBe(10)
    expect(input.witnessUtxo?.amount).toBe(50_000n)
    expect(input.tapLeafScript).toBeUndefined()
    expect(plan.virtualSize).toBe(Math.ceil((10.5 * 4 + 400 + 172) / 4))
  })

  it('refuses coins whose paths need different lock times', () => {
    expect(() =>
      sendAll([scriptUtxo(1, relativeLock), scriptUtxo(2, { ...relativeLock, lockTime: 300 })]),
    ).toThrow('different lock times')
  })

  it("checks the plan again and gives its transaction's txid", () => {
    const plan = sendAll([scriptUtxo(1, relativeLock)])
    const changed = withLeaf(plan, (transaction) => transaction.updateInput(0, { sequence: 9 }))

    expect(scriptPlanTxid(plan, network)).toBe(
      Transaction.fromPSBT(base64.decode(plan.psbtBase64)).id,
    )
    expect(() => scriptPlanTxid({ ...plan, psbtBase64: changed }, network)).toThrow(
      'does not match',
    )
    expect(() => signPlan(plan, new Map(), network)).toThrow('signed with their path')
  })

  it('signs each kind of digest with each key, as the witness carries it', () => {
    const hash = hex.encode(new Uint8Array(32).fill(7))
    const merkleRoot = hex.encode(new Uint8Array(32).fill(9))
    const publicKey = hex.decode(signer.publicKey)
    const [ecdsa, leaf, keyPath] = signScriptHashes(
      [
        { input: 0, hash, kind: 'ecdsa' },
        { input: 1, hash, kind: 'schnorr' },
        { input: 2, hash, kind: 'key-path', merkleRoot },
      ],
      [0, 1, 2].map(() => new Map([[4, signer.privateKey]])),
    )
    const [outputKey] = taprootTweakPubkey(publicKey.slice(1), hex.decode(merkleRoot))

    expect([ecdsa?.input, ecdsa?.key, leaf?.input, keyPath?.input]).toEqual([0, 4, 1, 2])
    expect(ecdsa?.signature.endsWith('01')).toBe(true)
    expect(
      secp256k1.verify(
        hex.decode(ecdsa?.signature ?? '').slice(0, -1),
        hex.decode(hash),
        publicKey,
        {
          prehash: false,
          format: 'der',
        },
      ),
    ).toBe(true)
    expect(
      schnorr.verify(hex.decode(leaf?.signature ?? ''), hex.decode(hash), publicKey.slice(1)),
    ).toBe(true)
    expect(schnorr.verify(hex.decode(keyPath?.signature ?? ''), hex.decode(hash), outputKey)).toBe(
      true,
    )
  })

  it('refuses an input without keys', () => {
    const hash = hex.encode(new Uint8Array(32))

    expect(() => signScriptHashes([{ input: 3, hash, kind: 'schnorr' }], [new Map()])).toThrow(
      'No keys for input 3',
    )
    expect(() => signScriptHashes([{ input: 3, hash, kind: 'schnorr' }], [])).toThrow(
      'Every input needs its signing keys',
    )
  })

  it('checks each funding transaction once against the coins it pays', () => {
    const spend = {
      kind: 'script' as const,
      outputType: 'p2wsh' as const,
      walletId: 'vault',
      chain: 'receive' as const,
      index: 1,
      path: null,
    }
    const first = signableUtxo(1, keys.receive, 50_000n, { spend, vout: 1 })
    const second = { ...first, vout: 0, value: 1_000n }
    const funding = new Map([[first.txid, first.previousTransactionHex ?? '']])

    const firstOnly = checkPreviousTransactions([first], funding)
    expect([...firstOnly.keys()]).toEqual([outpointOf(first)])

    const remaining = checkPreviousTransactions([first, second], funding, firstOnly)
    expect([...remaining.keys()]).toEqual([outpointOf(second)])
    const verified = new Map([...firstOnly, ...remaining])
    expect(checkPreviousTransactions([first, second], new Map(), verified).size).toBe(0)
    expect(() =>
      checkPreviousTransactions([{ ...first, value: 60_000n }], new Map(), verified),
    ).toThrow("isn't what its previous transaction pays")
    expect(() => checkPreviousTransactions([{ ...first, value: 60_000n }], funding)).toThrow(
      "isn't what its previous transaction pays",
    )
    expect(() => checkPreviousTransactions([{ ...first, vout: 5 }], funding)).toThrow(
      "isn't what its previous transaction pays",
    )
    expect(() => checkPreviousTransactions([first], new Map())).toThrow(
      'needs its previous transaction',
    )
    expect(() =>
      checkPreviousTransactions(
        [{ ...first, txid: 'aa'.repeat(32) }],
        new Map([['aa'.repeat(32), first.previousTransactionHex ?? '']]),
      ),
    ).toThrow(`isn't ${'aa'.repeat(32)}`)
  })
})
