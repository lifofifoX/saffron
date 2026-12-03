import { hex } from '@scure/base'
import type { TaprootScriptTree } from '@scure/btc-signer/payment.js'
import { describe, expect, it } from 'vitest'
import { networks, taprootOutput } from '../src'
import vectors from './vectors/bip341-script-pubkey.json'

type VectorLeaf = { id: number; script: string; leafVersion: number }
type VectorTree = VectorLeaf | VectorTree[]

function toScriptTree(tree: VectorTree): TaprootScriptTree {
  if (Array.isArray(tree)) return tree.map(toScriptTree)

  return { script: hex.decode(tree.script), leafVersion: tree.leafVersion }
}

describe('BIP341 scriptPubKey vectors', () => {
  it.each(vectors.map((vector, index) => ({ index, vector })))('case $index', ({ vector }) => {
    const { internalPubkey, scriptTree } = vector.given
    const output = taprootOutput(
      hex.decode(internalPubkey),
      networks.mainnet,
      scriptTree ? toScriptTree(scriptTree as VectorTree) : undefined,
    )

    expect(hex.encode(output.outputKey)).toBe(vector.intermediary.tweakedPubkey)
    expect(hex.encode(output.scriptPubKey)).toBe(vector.expected.scriptPubKey)
    expect(output.address).toBe(vector.expected.bip350Address)

    if (!vector.intermediary.merkleRoot) return

    expect(output.merkleRoot && hex.encode(output.merkleRoot)).toBe(vector.intermediary.merkleRoot)
  })
})
