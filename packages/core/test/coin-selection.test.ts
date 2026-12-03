import { describe, expect, it } from 'vitest'
import { InsufficientFundsError, outpointOf, selectCoins, type WalletUtxo } from '../src'
import { external, keys, network, walletUtxo } from './wallet-fixtures'

function select(candidates: WalletUtxo[], amount: bigint, feeRate = 1) {
  return selectCoins({
    requiredInputs: [],
    candidates,
    outputs: [{ address: external.segwit, value: amount }],
    feeRate,
    changeAddress: keys.change.address,
    network,
  })
}

function insufficientFunds(run: () => unknown): InsufficientFundsError {
  try {
    run()
  } catch (error) {
    if (error instanceof InsufficientFundsError) return error

    throw error
  }

  throw new Error('Expected InsufficientFundsError')
}

describe('selectCoins', () => {
  it('spends an exact match without change', () => {
    const selection = select([walletUtxo(1, keys.receive, 10_110n)], 10_000n)

    expect(selection).toMatchObject({ fee: 110n, change: 0n, virtualSize: 110 })
  })

  it('adds change when it is at least the dust limit after its own fee', () => {
    const selection = select([walletUtxo(1, keys.receive, 10_435n)], 10_000n)

    expect(selection).toMatchObject({ fee: 141n, change: 294n, virtualSize: 141 })
  })

  it('gives leftover below the dust limit to the fee', () => {
    const selection = select([walletUtxo(1, keys.receive, 10_434n)], 10_000n)

    expect(selection).toMatchObject({ fee: 434n, change: 0n, virtualSize: 110 })
  })

  it('selects the largest candidates first', () => {
    const candidates = [
      walletUtxo(1, keys.receive, 1_000n),
      walletUtxo(2, keys.receive, 50_000n),
      walletUtxo(3, keys.receive, 20_000n),
    ]
    const selection = select(candidates, 10_000n)

    expect(selection.inputs.map((utxo) => utxo.value)).toEqual([50_000n])
    expect(selection.change).toBe(39_859n)
  })

  it('adds candidates until the outputs and fee are covered', () => {
    const candidates = [
      walletUtxo(1, keys.receive, 6_000n),
      walletUtxo(2, keys.receive, 5_000n),
      walletUtxo(3, keys.receive, 4_000n),
    ]
    const selection = select(candidates, 10_000n, 2)

    expect(selection.inputs.map((utxo) => utxo.value)).toEqual([6_000n, 5_000n])
    expect(selection.fee).toBe(418n)
    expect(selection.change).toBe(582n)
  })

  it('breaks ties by outpoint so the result does not depend on input order', () => {
    const first = walletUtxo(1, keys.receive, 20_000n)
    const second = walletUtxo(2, keys.receive, 20_000n)

    expect(select([second, first], 10_000n).inputs.map(outpointOf)).toEqual([outpointOf(first)])
    expect(select([first, second], 10_000n).inputs.map(outpointOf)).toEqual([outpointOf(first)])
  })

  it('puts required inputs first and never selects them twice', () => {
    const inscription = walletUtxo(1, keys.ordinals, 10_000n)
    const selection = selectCoins({
      requiredInputs: [inscription],
      candidates: [inscription, walletUtxo(2, keys.receive, 3_000n)],
      outputs: [{ address: external.taproot, value: 10_000n }],
      feeRate: 1,
      changeAddress: keys.change.address,
      network,
    })

    expect(selection.inputs.map(outpointOf)).toEqual([
      outpointOf(inscription),
      outpointOf(walletUtxo(2, keys.receive, 3_000n)),
    ])
    expect(selection.fee + selection.change).toBe(3_000n)
  })

  it('reports what was required and what was available', () => {
    const error = insufficientFunds(() =>
      select([walletUtxo(1, keys.receive, 5_000n), walletUtxo(2, keys.receive, 4_000n)], 9_000n),
    )

    expect(error.required).toBe(9_178n)
    expect(error.available).toBe(9_000n)
  })

  it('fails without candidates', () => {
    const error = insufficientFunds(() => select([], 1_000n))

    expect(error.available).toBe(0n)
  })

  it('rejects a non-positive fee rate', () => {
    expect(() => select([walletUtxo(1, keys.receive, 50_000n)], 10_000n, 0)).toThrow(RangeError)
  })
  it('takes the fee a replacement asks for its size, not just a rate', () => {
    const selection = selectCoins({
      requiredInputs: [],
      candidates: [walletUtxo(1, keys.receive, 20_000n)],
      outputs: [{ address: external.segwit, value: 10_000n }],
      feeRate: 1,
      feeFor: (virtualSize) => 1_500n + BigInt(virtualSize),
      changeAddress: keys.change.address,
      network,
    })

    expect(selection.fee).toBe(1_500n + BigInt(selection.virtualSize))
    expect(selection.change).toBe(20_000n - 10_000n - selection.fee)
  })
})
