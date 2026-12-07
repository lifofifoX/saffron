import { hex } from '@scure/base'
import { p2tr, p2tr_pk, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import {
  buildBitcoinSend,
  buildInscriptionSend,
  firstOrdinalsOnly,
  gapLimit,
  inputOutpoints,
  inscriptionSendMessages,
  isCoinbaseTransaction,
  type OwnAddress,
  outpointOf,
  ownAddressLookup,
  planFromTransaction,
  readRawTransaction,
  type ScriptPath,
  type SpendContext,
  type TransactionPlan,
  transactionOutputs,
  unsignedTransactionOf,
  type WalletUtxo,
} from '../src'
import { external, inscriptionId, keys, network, walletUtxo } from './wallet-fixtures'

const tree = p2tr(
  hex.decode(keys.ordinals.publicKey).slice(1),
  { script: p2tr_pk(hex.decode(keys.secondReceive.publicKey).slice(1)).script },
  undefined,
  true,
)
const path: ScriptPath = {
  sequence: 0xfffffffd,
  lockTime: 0,
  older: null,
  after: null,
  inputWeight: 400,
}
const context: SpendContext = {
  lockedOutpoints: new Set(),
  tipHeight: 500,
  tipMedianTime: 1_800_000_000,
}

function vaultCoin(id: number, overrides: Partial<WalletUtxo> = {}): WalletUtxo {
  return walletUtxo(id, keys.receive, 50_000n, {
    scriptPubKey: hex.encode(tree.script),
    confirmations: 10,
    spend: {
      kind: 'script',
      outputType: 'p2tr',
      walletId: 'vault',
      chain: 'receive',
      index: 1,
      path: null,
    },
    ...overrides,
  })
}

function onPath(coins: WalletUtxo[], chosen = path): WalletUtxo[] {
  return coins.map((coin) =>
    coin.spend.kind === 'script' ? { ...coin, spend: { ...coin.spend, path: chosen } } : coin,
  )
}

function sendFrom(coins: WalletUtxo[], amount: bigint | 'max' = 30_000n): string {
  return unsignedHex(
    buildBitcoinSend({
      spendable: onPath(coins),
      recipient: external.taproot,
      amount,
      feeRate: 2,
      changeAddress: keys.change.address,
      network,
    }),
  )
}

function ownAddress(usedChange = false) {
  return (address: string): OwnAddress | null => {
    if (address === keys.change.address) return { role: 'change', index: 0, used: usedChange }
    if (address === keys.secondReceive.address) return { role: 'receive', index: 1, used: false }

    return null
  }
}

function unsignedHex(plan: TransactionPlan): string {
  return unsignedTransactionOf(plan.psbtBase64)
}

function check(transactionHex: string, coins: WalletUtxo[], overrides = {}) {
  return planFromTransaction({
    transactionHex,
    coins,
    path,
    context,
    network,
    ownAddress: ownAddress(),
    ...overrides,
  })
}

describe('planFromTransaction', () => {
  it("rebuilds a send from the wallet's own coins and labels its change", () => {
    const coins = [vaultCoin(1), vaultCoin(2)]
    const transactionHex = sendFrom(coins)
    const checked = check(transactionHex, coins)

    expect(checked.txid).toBe(Transaction.fromRaw(hex.decode(transactionHex)).id)
    expect(checked.changeIndex).toBe(0)
    expect(checked.plan.outputs.map((output) => output.kind)).toEqual(['recipient', 'change'])
    expect(checked.plan.feeRate).toBeGreaterThanOrEqual(2)
  })

  it('names outputs that pay the wallet back', () => {
    const coins = [vaultCoin(1)]
    const transactionHex = unsignedHex(
      buildBitcoinSend({
        spendable: onPath(coins),
        recipient: keys.secondReceive.address,
        amount: 'max',
        feeRate: 2,
        changeAddress: keys.change.address,
        network,
      }),
    )

    expect(check(transactionHex, coins).ownReceiveOutputs).toEqual([
      { output: 0, role: 'receive', index: 1 },
    ])
  })

  it('refuses coins the wallet does not hold or must not spend', () => {
    const coins = [vaultCoin(1), vaultCoin(2)]
    const transactionHex = sendFrom(coins, 'max')

    expect(() => check(transactionHex, [vaultCoin(1)])).toThrow(
      "Input 1 isn't a coin of this wallet",
    )
    expect(() =>
      check(transactionHex, coins, {
        context: { ...context, lockedOutpoints: new Set([outpointOf(coins[1] as WalletUtxo)]) },
      }),
    ).toThrow('Input 1 is protected')

    // The proposer's view missed the inscription the reader's own ord reports.
    const inscribed = [
      vaultCoin(1),
      vaultCoin(2, { inscriptions: [inscriptionId(9)], inscriptionCount: 1 }),
    ]

    expect(() => check(transactionHex, inscribed)).toThrow('Input 1 is protected')

    const fresh = [vaultCoin(1, { confirmations: 0 })]

    expect(() => check(sendFrom(fresh, 'max'), fresh)).toThrow("Input 0 isn't confirmed")
  })

  it('takes a coin worth less than its fee at this rate, but only once it is confirmed', () => {
    const coins = [vaultCoin(1), vaultCoin(2, { value: 600n })]
    const transactionHex = unsignedHex(
      buildBitcoinSend({
        spendable: onPath(coins),
        recipient: external.taproot,
        amount: 'max',
        feeRate: 10,
        changeAddress: keys.change.address,
        network,
      }),
    )

    expect(check(transactionHex, coins).plan.inputs).toHaveLength(2)

    // ord may not have read the coin's inscriptions yet, so it could carry one.
    for (const pending of [{ confirmations: 0 }, { indexed: false }]) {
      const unread = [vaultCoin(1), vaultCoin(2, { value: 600n, ...pending })]

      expect(() => check(transactionHex, unread)).toThrow("Input 1 isn't confirmed")
    }
  })

  it('refuses a transaction larger than nodes relay', () => {
    const heavy = { ...path, inputWeight: 250_000 }
    const coins = [vaultCoin(1, { value: 1_000_000n }), vaultCoin(2, { value: 1_000_000n })]
    const transactionHex = unsignedHex(
      buildBitcoinSend({
        spendable: onPath(coins, heavy),
        recipient: external.taproot,
        amount: 'max',
        feeRate: 1,
        changeAddress: keys.change.address,
        network,
      }),
    )

    expect(() => check(transactionHex, coins, { path: heavy })).toThrow(
      'this transaction is larger than nodes relay',
    )
  })

  it('refuses a coin the spend path has not opened yet', () => {
    const waiting = { ...path, sequence: 10, older: 10 }
    const coins = [vaultCoin(1, { confirmations: 5 })]
    const transactionHex = unsignedHex(
      buildBitcoinSend({
        spendable: onPath(coins, waiting),
        recipient: external.taproot,
        amount: 'max',
        feeRate: 2,
        changeAddress: keys.change.address,
        network,
      }),
    )

    expect(() => check(transactionHex, coins, { path: waiting })).toThrow(
      'Input 0 is still timelocked on this spend path',
    )
    expect(() => check(transactionHex, coins)).toThrow(
      "This isn't the transaction this wallet's coins and spend path build",
    )
  })

  it('refuses change to a used address', () => {
    const coins = [vaultCoin(1), vaultCoin(2)]

    expect(() => check(sendFrom(coins), coins, { ownAddress: ownAddress(true) })).toThrow(
      'Output 1 pays a change address this wallet used',
    )
  })

  it("sends an inscription's own coin, with fees from clean coins", () => {
    const inscription = vaultCoin(1, {
      value: 10_000n,
      role: 'ordinals',
      inscriptions: [inscriptionId(1)],
      inscriptionCount: 1,
    })
    const coins = [inscription, vaultCoin(2)]
    const [inscriptionInput, ...spendable] = onPath(coins)

    if (!inscriptionInput) throw new Error('No inscription coin')

    const transactionHex = unsignedHex(
      buildInscriptionSend({
        inscriptionUtxo: inscriptionInput,
        spendable,
        recipient: external.taproot,
        feeRate: 2,
        changeAddress: keys.change.address,
        network,
      }),
    )
    const checked = check(transactionHex, coins)

    expect(checked.plan.outputs.map((output) => output.kind)).toEqual(['inscription', 'change'])
    expect(() =>
      check(transactionHex, coins, {
        context: { ...context, lockedOutpoints: new Set([outpointOf(inscription)]) },
      }),
    ).toThrow(inscriptionSendMessages['user-locked'])
    expect(() =>
      check(
        unsignedHex(
          buildInscriptionSend({
            inscriptionUtxo: inscriptionInput,
            spendable,
            recipient: keys.change.address,
            feeRate: 2,
            changeAddress: external.taproot,
            network,
          }),
        ),
        coins,
      ),
    ).toThrow('Output 0 sends the inscription to a change address')
  })
})

describe('reading a proposed transaction', () => {
  it('lists its outpoints and what it pays', () => {
    const coins = [vaultCoin(1), vaultCoin(2)]
    const transactionHex = sendFrom(coins, 70_000n)

    expect(new Set(inputOutpoints(transactionHex))).toEqual(new Set(coins.map(outpointOf)))
    expect(transactionOutputs(transactionHex, network)).toEqual([
      { address: external.taproot, value: 70_000n },
      { address: keys.change.address, value: expect.any(BigInt) },
    ])
  })

  it('keeps every coin of the transaction a replacement replaces', () => {
    const [kept, other] = onPath([
      vaultCoin(1, { value: 20_000n }),
      vaultCoin(2, { value: 90_000n }),
    ])

    if (!kept || !other) throw new Error('No coins')

    const plan = buildBitcoinSend({
      spendable: [other],
      keptInputs: [kept],
      recipient: external.taproot,
      amount: 30_000n,
      feeRate: 4,
      changeAddress: keys.change.address,
      network,
    })

    expect(plan.inputs.map(outpointOf)).toEqual([outpointOf(kept), outpointOf(other)])
  })

  it('tells a coinbase from a transaction that spends coins', () => {
    // A regtest block's coinbase, with its witness commitment.
    const coinbase =
      '020000000001010000000000000000000000000000000000000000000000000000000000000000ffffffff0302aa19feffffff02270100000000000016001466a8b23ea01ff8f3f4ab65844f18f6da7c5e72770000000000000000266a24aa21a9ed803c9b6950416db3c844013f3590165c0fbc8c7239d426d77fe0cde17f2cacf601200000000000000000000000000000000000000000000000000000000000000000a9190000'

    expect(isCoinbaseTransaction(readRawTransaction(coinbase))).toBe(true)
    expect(isCoinbaseTransaction(readRawTransaction(sendFrom([vaultCoin(1)])))).toBe(false)
  })
})

describe('ownAddressLookup', () => {
  const payment = (chain: string, index: number) => `${chain}-${index}`

  it('knows each lane up to a full gap past its last used index', () => {
    const lookup = ownAddressLookup(
      { ordinalsChain: true, ordinals: (index) => `ordinals-${index}`, payment },
      { receive: [3], change: [], ordinals: [2] },
    )

    expect(lookup('ordinals-0')).toEqual({ role: 'ordinals', index: 0, used: true })
    expect(lookup(`ordinals-${2 + gapLimit}`)).toEqual({
      role: 'ordinals',
      index: 2 + gapLimit,
      used: true,
    })
    expect(lookup(`ordinals-${3 + gapLimit}`)).toBeNull()
    expect(lookup('receive-3')).toEqual({ role: 'receive', index: 3, used: true })
    expect(lookup(`receive-${3 + gapLimit}`)).toEqual({
      role: 'receive',
      index: 3 + gapLimit,
      used: false,
    })
    expect(lookup(`receive-${4 + gapLimit}`)).toBeNull()
    expect(lookup(`change-${gapLimit - 1}`)).toEqual({
      role: 'change',
      index: gapLimit - 1,
      used: false,
    })
    expect(lookup(`change-${gapLimit}`)).toBeNull()
  })

  it('knows the receive lane a full gap past the last address handed out', () => {
    const handedOut = 3 * gapLimit
    const lookup = ownAddressLookup(
      { ordinalsChain: true, ordinals: (index) => `ordinals-${index}`, payment },
      { receive: [3], change: [], ordinals: [], handedOutReceive: handedOut },
    )

    expect(lookup(`receive-${handedOut + gapLimit}`)).toEqual({
      role: 'receive',
      index: handedOut + gapLimit,
      used: false,
    })
    expect(lookup(`receive-${handedOut + gapLimit + 1}`)).toBeNull()
    expect(lookup(`change-${gapLimit}`)).toBeNull()
  })

  it('knows only the first ordinals address where the lane is one address', () => {
    const lookup = ownAddressLookup(
      { ordinalsChain: false, ordinals: firstOrdinalsOnly('ordinals'), payment },
      { receive: [], change: [], ordinals: [] },
    )

    expect(lookup('ordinals')).toEqual({ role: 'ordinals', index: 0, used: true })
    expect(lookup('receive-0')).toEqual({ role: 'receive', index: 0, used: false })
    expect(() => firstOrdinalsOnly('ordinals')(1)).toThrow('no ordinals address at index 1')
  })
})
