import { describe, expect, it } from 'vitest'
import {
  assertPlacements,
  misplacedSatsMessage,
  outpointOf,
  placementsOf,
  signPlan,
  wholePlacement,
} from '../src'
import { createPlan, type PlannedOutput } from '../src/transactions/plan'
import { external, inscriptionId, keys, network, privateKeys, walletUtxo } from './wallet-fixtures'

const inscribed = { outpoint: 'a:0', value: 10_000n }
const payment = { outpoint: 'b:0', value: 50_000n }

describe('placements', () => {
  it("records where each coin's SATS land, and holds a transaction to them", () => {
    const outputs = [{ value: 10_000n }, { value: 20_000n }, { value: 29_000n }]
    const placements = placementsOf([inscribed, payment], outputs, new Set(['a:0']))

    expect(placements).toEqual([
      { outpoint: 'a:0', sats: [{ outputIndex: 0, offset: 0n, start: 0n, length: 10_000n }] },
    ])
    expect(() =>
      assertPlacements(
        [inscribed, payment],
        [...outputs.slice(0, 2), { value: 25_000n }],
        placements,
      ),
    ).not.toThrow()
  })

  it('refuses a coin whose SATS shift, split or go to the fee', () => {
    const placements = [wholePlacement(inscribed, 0)]

    for (const outputs of [
      [{ value: 1_000n }, { value: 50_000n }], // shifted into a later output
      [{ value: 9_000n }, { value: 50_000n }], // split across two
      [{ value: 9_000n }], // its tail paid as fee
    ]) {
      expect(() => assertPlacements([inscribed, payment], outputs, placements)).toThrow(
        misplacedSatsMessage,
      )
    }
    expect(() => assertPlacements([payment], [{ value: 49_000n }], placements)).toThrow(
      misplacedSatsMessage,
    )
  })

  it('refuses to record a coin that already pays part of the fee', () => {
    expect(() => placementsOf([inscribed], [{ value: 9_000n }], new Set(['a:0']))).toThrow(
      misplacedSatsMessage,
    )
  })

  it('keeps a plan to its placements when built and again when signed', () => {
    const coin = walletUtxo(1, keys.ordinals, 10_000n, { inscriptions: [inscriptionId(1)] })
    const funding = walletUtxo(2, keys.ordinals, 40_000n)
    const outputs: PlannedOutput[] = [
      { address: keys.ordinals.address, value: 10_000n, kind: 'inscription' },
      { address: external.taproot, value: 39_000n, kind: 'recipient' },
    ]
    const draft = {
      inputs: [coin, funding],
      outputs,
      feeRate: 5,
      virtualSize: 200,
      network,
      placements: [wholePlacement({ outpoint: outpointOf(coin), value: coin.value }, 0)],
    }
    const plan = createPlan(draft)

    expect(plan.placements).toEqual(draft.placements)
    expect(() => createPlan({ ...draft, inputs: [funding, coin] })).toThrow()
    expect(() =>
      signPlan(
        { ...plan, placements: [wholePlacement({ outpoint: 'c:0', value: 1n }, 0)] },
        privateKeys,
        network,
      ),
    ).toThrow(misplacedSatsMessage)
  })
})
