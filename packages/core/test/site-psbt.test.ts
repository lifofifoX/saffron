import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js'
import { hex } from '@scure/base'
import { Script, SigHash, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import {
  AssetAtRiskError,
  addressForScriptType,
  maximumInscriptionsPerCoin,
  type OwnAddress,
  outpointOf,
  type PreviousOutput,
  parseAddress,
  readSitePsbt,
  reviewSitePsbt,
  type SitePsbtCheck,
  sighashMessages,
  signSitePsbt,
  type ToSignInput,
  type WalletUtxo,
} from '../src'
import {
  external,
  type FixtureKey,
  fakeTxid,
  inscriptionId,
  keys,
  network,
  privateKeys,
  signableUtxo,
  walletUtxo,
} from './wallet-fixtures'

const listingSighash = SigHash.SINGLE_ANYONECANPAY
const inscription = inscriptionId(7)
const inscribed = walletUtxo(1, keys.ordinals, 10_000n, { inscriptions: [inscription] })
const bumps = [
  signableUtxo(2, keys.receive, 600n),
  signableUtxo(3, keys.receive, 600n, { vout: 1 }),
]
const funding = signableUtxo(4, keys.secondReceive, 100_000n)
const roles = new Map<string, OwnAddress>([
  [keys.ordinals.address, { role: 'ordinals', index: 0, used: true }],
  [keys.receive.address, { role: 'receive', index: 0, used: true }],
  [keys.secondReceive.address, { role: 'receive', index: 1, used: true }],
  [keys.change.address, { role: 'change', index: 0, used: false }],
])

// Another wallet's key, a private key of its own, at none of this wallet's addresses.
function otherWalletKey(): FixtureKey {
  const privateKey = new Uint8Array(32).fill(7)
  const publicKey = secp256k1.getPublicKey(privateKey, true)
  const address = addressForScriptType(publicKey, 'p2tr', network)

  return {
    scriptType: 'p2tr',
    role: 'ordinals',
    publicKey: hex.encode(publicKey),
    path: 'm',
    privateKey,
    address,
    scriptPubKey: hex.encode(parseAddress(address, network).scriptPubKey),
  }
}

const seller = otherWalletKey()
const sellerCoin = walletUtxo(50, seller, 10_000n, { inscriptions: [inscription] })
const sellerRead = new Map<string, PreviousOutput>([
  [
    outpointOf(sellerCoin),
    { value: 10_000n, scriptPubKey: sellerCoin.scriptPubKey, inscriptions: [inscription] },
  ],
])

function check(
  previousOutputs = new Map<string, PreviousOutput>(),
  otherWallets = new Map<string, string>(),
): SitePsbtCheck {
  return {
    previousOutputs,
    context: { lockedOutpoints: new Set(), tipHeight: 200, tipMedianTime: 0 },
    network,
    ownAddress: (address) => roles.get(address) ?? null,
    otherWalletName: (address) => otherWallets.get(address) ?? null,
  }
}

function input(coin: WalletUtxo, fields: Record<string, unknown> = {}) {
  return {
    txid: coin.txid,
    index: coin.vout,
    witnessUtxo: { script: hex.decode(coin.scriptPubKey), amount: coin.value },
    ...fields,
  }
}

function psbtOf(build: (transaction: Transaction) => void): Uint8Array {
  const transaction = new Transaction({ allowUnknownOutputs: true })

  build(transaction)

  return transaction.toPSBT()
}

function addOutput(transaction: Transaction, address: string, value: bigint): void {
  transaction.addOutput({ script: parseAddress(address, network).scriptPubKey, amount: value })
}

// A site writes its PSBT with any tool, so one that checks no output script.
function uncheckedPsbtOf(build: (transaction: Transaction) => void): Uint8Array {
  const transaction = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true })

  build(transaction)

  return transaction.toPSBT()
}

// The address's program pushed with OP_PUSHDATA1, which btc-signer decodes to the same address. By
// consensus it is no witness program, so anyone can spend it.
function pushedAnotherWay(address: string): Uint8Array {
  const [version = 0, ...program] = parseAddress(address, network).scriptPubKey

  return Uint8Array.from([version, 0x4c, ...program])
}

const opReturn = Script.encode(['RETURN', new Uint8Array([1, 2, 3])])
const anyoneCanSpend = Script.encode(['OP_1'])

// The extension's sync carries no previous transaction on its coins.
function synced(coin: WalletUtxo): WalletUtxo {
  const { previousTransactionHex: _previousTransactionHex, ...rest } = coin

  return rest
}

function review(
  psbt: Uint8Array,
  coins: WalletUtxo[],
  toSign: ToSignInput[] | null = null,
  previous?: Map<string, PreviousOutput>,
) {
  const site = readSitePsbt({ psbt, toSign, coins })

  return { site, review: reviewSitePsbt(site, check(previous)) }
}

// The seller's listing: its inscription for 50,000 SATS to its payment address.
function listed(): Uint8Array {
  const listing = psbtOf((transaction) => {
    transaction.addInput(input(inscribed, { sighashType: listingSighash }))
    addOutput(transaction, keys.receive.address, 50_000n)
  })
  const { site } = review(listing, [inscribed])

  return signSitePsbt(site, new Map(), privateKeys, true, network).psbt
}

describe('a listing', () => {
  it('is reviewed alone: the coin, for the output at its index', () => {
    const listing = psbtOf((transaction) => {
      transaction.addInput(input(inscribed, { sighashType: listingSighash }))
      addOutput(transaction, keys.receive.address, 50_000n)
    })
    const { review: reviewed } = review(listing, [inscribed])

    expect(reviewed.commitment).toBe('listing')
    expect(reviewed.listings).toEqual([
      {
        input: 0,
        outpoint: outpointOf(inscribed),
        value: 10_000n,
        inscriptions: [inscription],
        inscriptionCount: 1,
        payment: { output: 0, address: keys.receive.address, value: 50_000n, own: 'receive' },
      },
    ])
    expect(reviewed.fee).toBeNull()
  })

  it('names the coin’s value, every inscription it carries, and who the payment pays', () => {
    const large = synced(signableUtxo(16, keys.receive, 100_000_000n))
    const many = walletUtxo(17, keys.ordinals, 10_000n, {
      inscriptions: [inscription],
      inscriptionCount: 25,
    })
    const listing = psbtOf((transaction) => {
      transaction.addInput(input(large, { sighashType: listingSighash }))
      transaction.addInput(input(many, { sighashType: listingSighash }))
      addOutput(transaction, external.taproot, 546n)
      addOutput(transaction, keys.ordinals.address, 50_000n)
    })
    const { review: reviewed } = review(listing, [large, many])

    expect(reviewed.listings).toMatchObject([
      { value: 100_000_000n, payment: { value: 546n, own: null } },
      { inscriptionCount: 25, payment: { own: 'ordinals' } },
    ])
    expect(reviewed.ownNotices).toEqual([
      'The payment for input 0 goes to someone else',
      'The payment for input 0 is less than its coin holds; whoever buys it gets the rest',
    ])
  })

  it('warns of nothing when it pays this wallet more than the coin holds', () => {
    const listing = psbtOf((transaction) => {
      transaction.addInput(input(inscribed, { sighashType: listingSighash }))
      addOutput(transaction, keys.receive.address, 50_000n)
    })

    expect(review(listing, [inscribed]).review.ownNotices).toEqual([])
  })

  it('refuses a payment to an output with no address, which nobody could pay', () => {
    const listing = psbtOf((transaction) => {
      transaction.addInput(input(inscribed, { sighashType: listingSighash }))
      transaction.addOutput({ script: opReturn, amount: 0n })
    })

    expect(() => review(listing, [inscribed])).toThrow(/output 0, which has no address/)
  })

  it('needs, for a Taproot signature, every other input’s coin, which btc-signer reads', () => {
    const other = { txid: hex.decode(walletUtxo(99, keys.change, 1_000n).txid), index: 0 }
    const listing = (fields = {}) =>
      psbtOf((transaction) => {
        transaction.addInput({ ...other, ...fields })
        transaction.addInput(input(inscribed, { sighashType: listingSighash }))
        addOutput(transaction, external.segwit, 1_000n)
        addOutput(transaction, keys.receive.address, 50_000n)
      })

    expect(() => review(listing(), [inscribed])).toThrow(/doesn't carry the coin it spends/)

    const carried = listing({
      witnessUtxo: { script: hex.decode(keys.change.scriptPubKey), amount: 1_000n },
    })
    const { site } = review(carried, [inscribed])

    expect(signSitePsbt(site, new Map(), privateKeys, true, network).completed).toBeNull()
  })

  it('holds in a buyer’s transaction that pays its output', () => {
    const signed = Transaction.fromPSBT(listed())
    const sellerInput = signed.getInput(0)
    const buy = new Transaction()

    addOutput(buy, external.segwit, 1_200n)
    addOutput(buy, external.taproot, 10_000n)
    buy.addOutput(signed.getOutput(0))
    buy.addInput(input(bumps[0] as WalletUtxo))
    buy.addInput(input(bumps[1] as WalletUtxo))
    buy.addInput(sellerInput)

    const scripts = [0, 1, 2].map((index) => buy.getInput(index).witnessUtxo?.script as Uint8Array)
    const amounts = [0, 1, 2].map((index) => buy.getInput(index).witnessUtxo?.amount as bigint)
    const witness = buy.getInput(2).finalScriptWitness?.[0] as Uint8Array
    const sighash = buy.preimageWitnessV1(2, scripts, listingSighash, amounts)

    expect(witness.at(-1)).toBe(listingSighash)
    expect(
      schnorr.verify(
        witness.subarray(0, 64),
        sighash,
        hex.decode(inscribed.scriptPubKey).subarray(2),
      ),
    ).toBe(true)
  })

  it('needs an output at its index', () => {
    const listing = psbtOf((transaction) => {
      transaction.addInput(input(walletUtxo(5, keys.receive, 600n)))
      transaction.addInput(input(inscribed, { sighashType: listingSighash }))
      addOutput(transaction, keys.receive.address, 50_000n)
    })

    expect(() => review(listing, [inscribed], [{ index: 1 }])).toThrow(/no output 1/)
  })
})

// Another wallet's listing: its inscription for 50,000 SATS to its own address.
function sellerListing(): Uint8Array {
  const listing = psbtOf((transaction) => {
    transaction.addInput(input(sellerCoin, { sighashType: listingSighash }))
    addOutput(transaction, seller.address, 50_000n)
  })
  const site = readSitePsbt({ psbt: listing, toSign: null, coins: [sellerCoin] })
  const sellerKeys = new Map([[seller.publicKey, seller.privateKey]])

  return signSitePsbt(site, new Map(), sellerKeys, true, network).psbt
}

describe('a buy', () => {
  // btc-signer adds no input after a signed one, so the seller's signature goes in last.
  function buyPsbt(): Uint8Array {
    const listing = Transaction.fromPSBT(sellerListing())
    const { finalScriptWitness, ...unsigned } = listing.getInput(0)

    return psbtOf((transaction) => {
      transaction.addInput(input(bumps[0] as WalletUtxo))
      transaction.addInput(input(bumps[1] as WalletUtxo))
      transaction.addInput(unsigned)
      transaction.addInput(input(funding))
      addOutput(transaction, keys.receive.address, 1_200n)
      addOutput(transaction, keys.ordinals.address, 10_000n)
      transaction.addOutput(listing.getOutput(0))
      addOutput(transaction, keys.change.address, 49_000n)
      if (finalScriptWitness) transaction.updateInput(2, { finalScriptWitness }, true)
    })
  }

  const buyerCoins = [...bumps, funding]

  it('shows the fee, what leaves and the inscription landing at the ordinals address', () => {
    const { review: reviewed } = review(buyPsbt(), buyerCoins, null, sellerRead)

    expect(reviewed.commitment).toBe('whole')
    expect(reviewed.inputs.map(({ own, signs }) => [own, signs])).toEqual([
      [true, true],
      [true, true],
      [false, false],
      [true, true],
    ])
    expect(reviewed.fee).toBe(1_200n + 10_000n + 100_000n - 110_200n)
    expect(reviewed.feeRate).toBeGreaterThan(1)
    expect(reviewed.outputs[1]).toMatchObject({
      own: 'ordinals',
      inscriptions: [inscription],
      inscriptionCount: 1,
    })
    expect(reviewed.outputs[2]).toMatchObject({ address: seller.address, own: null })
    expect(reviewed.leaving).toBe(101_200n - 60_200n)
  })

  // Another's coin may hold any number, and a window that listed them all could be made as long
  // as a site liked.
  it("lists a coin's first inscriptions on the output it lands on, and counts them all", () => {
    const many = Array.from(
      { length: maximumInscriptionsPerCoin + 5 },
      (_, index) => `${inscription}${index}`,
    )
    const crowded = new Map<string, PreviousOutput>([
      [
        outpointOf(sellerCoin),
        { value: 10_000n, scriptPubKey: sellerCoin.scriptPubKey, inscriptions: many },
      ],
    ])
    const { review: reviewed } = review(buyPsbt(), buyerCoins, null, crowded)

    expect(reviewed.outputs[1]).toMatchObject({
      inscriptions: many.slice(0, maximumInscriptionsPerCoin),
      inscriptionCount: many.length,
    })
  })

  it('signs and finalizes a complete transaction with Saffron’s own fields', () => {
    const page = Transaction.fromPSBT(buyPsbt())

    page.updateInput(
      3,
      { bip32Derivation: [[hex.decode(keys.receive.publicKey), { fingerprint: 1, path: [0] }]] },
      true,
    )

    const { site } = review(page.toPSBT(), buyerCoins, null, sellerRead)
    const signed = signSitePsbt(site, sellerRead, privateKeys, true, network)
    const transaction = Transaction.fromPSBT(signed.psbt)

    expect(signed.completed).not.toBeNull()
    expect(transaction.isFinal).toBe(true)
    expect(transaction.getInput(3).bip32Derivation).toBeUndefined()
  })

  it('writes every own input before a Taproot signature reads their coins', () => {
    const payment = synced(signableUtxo(19, keys.receive, 50_000n))
    const psbt = psbtOf((transaction) => {
      transaction.addInput(input(inscribed))
      transaction.addInput({ txid: payment.txid, index: payment.vout })
      addOutput(transaction, external.taproot, 10_000n)
      addOutput(transaction, external.segwit, 49_000n)
    })
    const { site } = review(psbt, [inscribed, payment])

    expect(signSitePsbt(site, new Map(), privateKeys, true, network).completed).not.toBeNull()
  })

  it('records the txid of the transaction as finalized, which a nested SegWit script changes', () => {
    const nested = synced(signableUtxo(13, keys.nested, 50_000n))
    const psbt = psbtOf((transaction) => {
      transaction.addInput(input(nested))
      addOutput(transaction, external.segwit, 49_000n)
    })
    const { site } = review(psbt, [nested])
    const { completed } = signSitePsbt(site, new Map(), privateKeys, true, network)
    const extracted = Transaction.fromRaw(hex.decode(completed?.transactionHex ?? ''))

    expect(completed?.txid).toBe(extracted.id)
    expect(completed?.txid).not.toBe(site.txid)
  })

  it('keeps the page’s PSBTv2 lock time on its own input', () => {
    const plain = synced(signableUtxo(14, keys.receive, 50_000n))
    const transaction = new Transaction({ PSBTVersion: 2 })

    transaction.addInput({ ...input(plain), requiredHeightLocktime: 900_000 })
    addOutput(transaction, external.segwit, 49_000n)

    const { site } = review(transaction.toPSBT(2), [plain])
    const { psbt, completed } = signSitePsbt(site, new Map(), privateKeys, true, network)

    expect(Transaction.fromPSBT(psbt).lockTime).toBe(900_000)
    expect(completed?.txid).toBe(site.txid)
  })

  it('refuses another input’s coin it can’t read, or one the PSBT misstates', () => {
    expect(() => review(buyPsbt(), buyerCoins)).toThrow(/couldn't read the coin of input 2/)

    const lying = new Map(sellerRead)

    lying.set(outpointOf(sellerCoin), {
      ...(sellerRead.get(outpointOf(sellerCoin)) as PreviousOutput),
      value: 9_000n,
    })
    expect(() => review(buyPsbt(), buyerCoins, null, lying)).toThrow(/claims a coin other/)
  })
})

describe('refusing', () => {
  const plain = signableUtxo(9, keys.receive, 50_000n)

  function spendPlain(sighashType?: number, extra: (transaction: Transaction) => void = () => {}) {
    return psbtOf((transaction) => {
      transaction.addInput(input(plain, sighashType === undefined ? {} : { sighashType }))
      addOutput(transaction, external.segwit, 49_000n)
      extra(transaction)
    })
  }

  it('refuses NONE and ALL|ANYONECANPAY', () => {
    expect(() => review(spendPlain(SigHash.NONE), [plain])).toThrow(sighashMessages.none)
    expect(() => review(spendPlain(SigHash.ALL_ANYONECANPAY), [plain])).toThrow(
      sighashMessages.allAnyoneCanPay,
    )
  })

  it('refuses a listing signature and a whole one in one PSBT', () => {
    const mixed = spendPlain(undefined, (transaction) => {
      transaction.addInput(input(inscribed, { sighashType: listingSighash }))
    })

    expect(() => review(mixed, [plain, inscribed])).toThrow(sighashMessages.mixed)
  })

  it('refuses inputs toSignInputs names wrongly', () => {
    const psbt = spendPlain()

    expect(() => review(psbt, [])).toThrow(/Nothing in this PSBT/)
    expect(() => review(psbt, [], [{ index: 0 }])).toThrow(/isn't a coin of this wallet/)
    expect(() => review(psbt, [plain], [{ index: 1 }])).toThrow(/lacks/)
    expect(() => review(psbt, [plain], [{ index: 0, address: external.segwit }])).toThrow(
      /isn't at/,
    )
    expect(() => review(psbt, [plain], [{ index: 0, publicKey: keys.change.publicKey }])).toThrow(
      /isn't signed by/,
    )
    expect(() => review(psbt, [plain], [{ index: 0, sighashTypes: [listingSighash] }])).toThrow(
      /doesn't allow/,
    )
    expect(
      review(psbt, [plain], [{ index: 0, publicKey: keys.receive.publicKey }]).review.fee,
    ).toBe(1_000n)
  })

  it('refuses coins Send wouldn’t spend', () => {
    const stray = walletUtxo(10, keys.ordinals, 20_000n)
    const locked = {
      ...check(),
      context: { ...check().context, lockedOutpoints: new Set([outpointOf(inscribed)]) },
    }
    const listing = psbtOf((transaction) => {
      transaction.addInput(input(inscribed, { sighashType: listingSighash }))
      addOutput(transaction, keys.receive.address, 50_000n)
    })
    const strayPsbt = psbtOf((transaction) => {
      transaction.addInput(input(stray))
      addOutput(transaction, external.segwit, 19_000n)
    })

    expect(() =>
      reviewSitePsbt(readSitePsbt({ psbt: listing, toSign: null, coins: [inscribed] }), locked),
    ).toThrow(/locked/i)
    expect(() => review(strayPsbt, [stray])).toThrow(/wouldn't spend \(protected\)/)
  })

  it('blocks an inscription of Saffron’s that would go to the fee or be split', () => {
    const toFee = psbtOf((transaction) => {
      transaction.addInput(input(plain))
      transaction.addInput(input(inscribed))
      addOutput(transaction, external.segwit, 50_000n)
    })
    const split = psbtOf((transaction) => {
      transaction.addInput(input(inscribed))
      transaction.addInput(input(plain))
      addOutput(transaction, external.taproot, 5_000n)
      addOutput(transaction, external.segwit, 54_000n)
    })

    expect(() => review(toFee, [plain, inscribed])).toThrow(AssetAtRiskError)
    expect(() => review(split, [plain, inscribed])).toThrow(AssetAtRiskError)
  })

  it('blocks an inscription of Saffron’s landing whole in an output with no address', () => {
    for (const script of [opReturn, anyoneCanSpend]) {
      const unaddressed = psbtOf((transaction) => {
        transaction.addInput(input(inscribed))
        transaction.addInput(input(plain))
        transaction.addOutput({ script, amount: 10_000n })
        addOutput(transaction, keys.change.address, 49_000n)
      })

      expect(() => review(unaddressed, [inscribed, plain])).toThrow(AssetAtRiskError)
    }
  })

  it('warns when another’s inscription lands in an output with no address', () => {
    const unaddressed = psbtOf((transaction) => {
      transaction.addInput(input(sellerCoin))
      transaction.addInput(input(plain))
      transaction.addOutput({ script: opReturn, amount: 10_000n })
      addOutput(transaction, keys.change.address, 49_000n)
    })
    const { review: reviewed } = review(unaddressed, [plain], null, sellerRead)

    expect(reviewed.otherNotices).toEqual([
      "Input 0's inscription would land in an output with no address",
    ])
  })

  // A site can spend any number of coins ord hasn't indexed, so they share one notice.
  it('notes the coins ord hasn’t indexed in one notice, however many there are', () => {
    const others = [52, 53, 54].map(fakeTxid)
    const otherScript = hex.encode(parseAddress(external.taproot, network).scriptPubKey)
    const unindexed = new Map(
      others.map((txid): [string, PreviousOutput] => [
        `${txid}:0`,
        { value: 1_000n, scriptPubKey: otherScript, inscriptions: null },
      ]),
    )
    const psbt = (count: number) =>
      psbtOf((transaction) => {
        transaction.addInput(input(plain))
        for (const txid of others.slice(0, count)) transaction.addInput({ txid, index: 0 })
        addOutput(transaction, external.segwit, 49_000n)
      })

    expect(review(psbt(1), [plain], null, unindexed).review.otherNotices).toEqual([
      "ord hasn't indexed input 1's coin yet, so its inscriptions aren't shown",
    ])
    expect(review(psbt(3), [plain], null, unindexed).review.otherNotices).toEqual([
      "ord hasn't indexed the coins of 3 inputs yet, so their inscriptions aren't shown",
    ])
  })

  // Others' coins at the given address, each holding the given number of inscriptions, as Saffron
  // reads them from the chain.
  function othersCoins(count: number, inscriptionsEach: number) {
    const otherScript = hex.encode(parseAddress(external.taproot, network).scriptPubKey)
    const coins = Array.from({ length: count }, (_, position) => ({
      txid: fakeTxid(200 + position),
      inscriptions: Array.from({ length: inscriptionsEach }, (_, index) =>
        inscriptionId(1_000 * (position + 1) + index),
      ),
    }))
    const read = new Map(
      coins.map(({ txid, inscriptions }): [string, PreviousOutput] => [
        `${txid}:0`,
        { value: 1_000n, scriptPubKey: otherScript, inscriptions },
      ]),
    )

    return { coins, read }
  }

  // A site can spend any number of others' coins, so their risks share a notice for each outcome.
  it('notes the risks to others’ inscriptions in one notice for each outcome', () => {
    const { coins, read } = othersCoins(31, 1)
    const unaddressed = coins.slice(0, 30)
    const [toFee] = coins.slice(30)
    const psbt = psbtOf((transaction) => {
      for (const { txid } of unaddressed) transaction.addInput({ txid, index: 0 })
      transaction.addInput(input(plain))
      if (toFee) transaction.addInput({ txid: toFee.txid, index: 0 })
      for (const _ of unaddressed) transaction.addOutput({ script: opReturn, amount: 1_000n })
      addOutput(transaction, keys.change.address, 48_000n)
    })

    expect(review(psbt, [plain], null, read).review.otherNotices).toEqual([
      'The inscriptions of 30 inputs would land in an output with no address',
      "Input 31's inscription would be lost to the fee",
    ])
  })

  // A coin keeps only its first inscriptions, and so does the coin an output makes, however many
  // coins land on it.
  it('lists only a coin’s worth of inscriptions on an output, and counts them all', () => {
    const { coins, read } = othersCoins(3, maximumInscriptionsPerCoin)
    const psbt = psbtOf((transaction) => {
      for (const { txid } of coins) transaction.addInput({ txid, index: 0 })
      transaction.addInput(input(plain))
      addOutput(transaction, external.taproot, 3_000n)
      addOutput(transaction, keys.change.address, 48_000n)
    })
    const [landing] = review(psbt, [plain], null, read).review.outputs

    expect(landing?.inscriptions).toEqual(
      coins.flatMap(({ inscriptions }) => inscriptions).slice(0, maximumInscriptionsPerCoin),
    )
    expect(landing?.inscriptionCount).toBe(3 * maximumInscriptionsPerCoin)
  })

  // A site orders the inputs, so another's coin ahead of the wallet's fills the output's list.
  it("names the wallet's own inscription that leaves, though others' fill its output's list", () => {
    const { coins, read } = othersCoins(1, maximumInscriptionsPerCoin)
    const psbt = psbtOf((transaction) => {
      for (const { txid } of coins) transaction.addInput({ txid, index: 0 })
      transaction.addInput(input(inscribed))
      transaction.addInput(input(plain))
      addOutput(transaction, external.taproot, 1_000n + inscribed.value)
      addOutput(transaction, keys.change.address, 48_000n)
    })
    const reviewed = review(psbt, [inscribed, plain], null, read).review

    expect(reviewed.outputs[0]?.inscriptions).not.toContain(inscription)
    expect(reviewed.leavingInscriptions).toEqual([
      { input: 1, inscriptions: [inscription], inscriptionCount: 1 },
    ])
    expect(reviewed.ownNotices).toEqual(['Your inscription on input 1 goes to someone else'])
  })

  it('refuses one larger than nodes relay, sizing other inputs at the least an input takes', () => {
    const large = signableUtxo(11, keys.receive, 2_000_000n)
    const crowded = psbtOf((transaction) => {
      transaction.addInput(input(large))
      for (let output = 0; output < 4_000; output++) {
        addOutput(transaction, external.segwit, 1_000n)
      }
    })

    expect(() => readSitePsbt({ psbt: crowded, toSign: null, coins: [large] })).toThrow(
      /larger than nodes relay/,
    )
  })

  it('refuses a fee past the highest rate', () => {
    const large = signableUtxo(11, keys.receive, 2_000_000n)
    const tiny = psbtOf((transaction) => {
      transaction.addInput(input(large))
      addOutput(transaction, external.segwit, 1_000n)
    })

    expect(() => review(tiny, [large])).toThrow(/past what Saffron allows/)
  })

  it('caps the fee rate whatever the other inputs and outputs are', () => {
    const large = signableUtxo(11, keys.receive, 2_000_000n)
    const vault = walletUtxo(20, keys.change, 10_000n)
    const vaultScript = hex.encode(Script.encode([0, new Uint8Array(32)]))
    const vaultCoin = new Map<string, PreviousOutput>([
      [outpointOf(vault), { value: 10_000n, scriptPubKey: vaultScript, inscriptions: [] }],
    ])
    const withReturn = psbtOf((transaction) => {
      transaction.addInput(input(large))
      addOutput(transaction, external.segwit, 1_000n)
      transaction.addOutput({ script: opReturn, amount: 0n })
    })
    const withVault = psbtOf((transaction) => {
      transaction.addInput(input(large))
      transaction.addInput({ txid: vault.txid, index: vault.vout })
      addOutput(transaction, external.segwit, 1_000n)
    })

    expect(() => review(withReturn, [large])).toThrow(/past what Saffron allows/)
    expect(() => review(withVault, [large], null, vaultCoin)).toThrow(/past what Saffron allows/)
  })

  it('sizes an output with no address from its script', () => {
    const psbt = psbtOf((transaction) => {
      transaction.addInput(input(plain))
      addOutput(transaction, external.segwit, 48_000n)
      transaction.addOutput({ script: opReturn, amount: 0n })
    })

    expect(review(psbt, [plain]).review.feeRate).toBe(2_000 / Math.ceil(10.5 + 68 + 31 + 14))
  })

  // The signature covers the script's bytes and the chain keeps them, so the review carries them.
  it('gives the whole script of an output with no address, and says when it only writes data', () => {
    const psbt = psbtOf((transaction) => {
      transaction.addInput(input(plain))
      addOutput(transaction, external.segwit, 47_000n)
      transaction.addOutput({ script: opReturn, amount: 0n })
      transaction.addOutput({ script: anyoneCanSpend, amount: 1_000n })
    })
    const { outputs } = review(psbt, [plain]).review

    expect(outputs.map(({ address, script }) => ({ address, script }))).toEqual([
      { address: external.segwit, script: null },
      { address: null, script: { hex: '6a03010203', data: true } },
      { address: null, script: { hex: '51', data: false } },
    ])
  })

  it("sizes another's P2SH coin as a bare input, since its script could be anything", () => {
    const other = walletUtxo(21, keys.change, 10_000n)
    const p2shScript = hex.encode(Script.encode(['HASH160', new Uint8Array(20), 'EQUAL']))
    const otherCoin = new Map<string, PreviousOutput>([
      [outpointOf(other), { value: 10_000n, scriptPubKey: p2shScript, inscriptions: [] }],
    ])
    const psbt = psbtOf((transaction) => {
      transaction.addInput(input(plain))
      transaction.addInput({ txid: other.txid, index: other.vout })
      addOutput(transaction, external.segwit, 58_000n)
    })

    expect(review(psbt, [plain], null, otherCoin).review.feeRate).toBe(
      2_000 / Math.ceil(10.5 + 68 + 41 + 31),
    )
  })
})

describe("the wallet's own inscriptions leaving", () => {
  const plain = signableUtxo(31, keys.receive, 100_000n)

  function giveaway(coin: WalletUtxo): Uint8Array {
    return psbtOf((transaction) => {
      transaction.addInput(input(coin))
      transaction.addInput(input(plain))
      addOutput(transaction, external.taproot, coin.value)
      addOutput(transaction, external.segwit, 98_000n)
    })
  }

  it('warns when one goes to someone else', () => {
    expect(review(giveaway(inscribed), [inscribed, plain]).review.ownNotices).toEqual([
      'Your inscription on input 0 goes to someone else',
    ])
  })

  it('counts every inscription on the coin, not only those it names', () => {
    const ids = Array.from({ length: 20 }, (_, position) => inscriptionId(600 + position))
    const many = walletUtxo(34, keys.ordinals, 546n, { inscriptions: ids, inscriptionCount: 25 })

    expect(review(giveaway(many), [many, plain]).review.ownNotices).toEqual([
      'Your 25 inscriptions on input 0 go to someone else',
    ])
  })

  it("doesn't warn when it stays in the wallet", () => {
    const psbt = psbtOf((transaction) => {
      transaction.addInput(input(inscribed))
      transaction.addInput(input(plain))
      addOutput(transaction, keys.ordinals.address, inscribed.value)
      addOutput(transaction, external.segwit, 98_000n)
    })

    expect(review(psbt, [inscribed, plain]).review.ownNotices).toEqual([])
  })
})

// ord makes a new inscription the child of one its transaction spends, and reads it from the
// witness of an input, which Saffron never sees for one it doesn't sign. So a PSBT that only moves
// the wallet's inscription within the wallet, beside such an input, could give it children.
describe("the wallet's own inscriptions beside inputs Saffron doesn't sign", () => {
  const plain = signableUtxo(36, keys.receive, 100_000n)
  const other = { txid: fakeTxid(52), index: 0 }
  const read = new Map<string, PreviousOutput>([
    [
      `${other.txid}:0`,
      {
        value: 5_000n,
        scriptPubKey: hex.encode(parseAddress(external.taproot, network).scriptPubKey),
        inscriptions: [],
      },
    ],
  ])

  function besideAnother(coin: WalletUtxo, recipient: string): Uint8Array {
    return psbtOf((transaction) => {
      transaction.addInput(input(coin))
      transaction.addInput(other)
      addOutput(transaction, recipient, coin.value)
    })
  }

  it('warns of one that stays in the wallet, and names it', () => {
    const psbt = besideAnother(inscribed, keys.ordinals.address)
    const reviewed = review(psbt, [inscribed], null, read).review

    expect(reviewed.possibleParents).toEqual([
      { input: 0, inscriptions: [inscription], inscriptionCount: 1 },
    ])
    expect(reviewed.ownNotices).toEqual([
      "Your inscription on input 0 can get child inscriptions from the inputs you don't sign",
    ])
    expect(reviewed.leavingInscriptions).toEqual([])
  })

  it('counts every inscription on the coin, not only those it names', () => {
    const ids = Array.from({ length: 20 }, (_, position) => inscriptionId(700 + position))
    const many = walletUtxo(37, keys.ordinals, 546n, { inscriptions: ids, inscriptionCount: 25 })
    const reviewed = review(besideAnother(many, keys.ordinals.address), [many], null, read).review

    expect(reviewed.possibleParents).toEqual([
      { input: 0, inscriptions: ids, inscriptionCount: 25 },
    ])
    expect(reviewed.ownNotices).toEqual([
      "Your 25 inscriptions on input 0 can get child inscriptions from the inputs you don't sign",
    ])
  })

  it('says only that one goes to someone else when it does', () => {
    const psbt = besideAnother(inscribed, external.taproot)
    const reviewed = review(psbt, [inscribed], null, read).review

    expect(reviewed.possibleParents).toEqual([])
    expect(reviewed.ownNotices).toEqual(['Your inscription on input 0 goes to someone else'])
  })

  it('says nothing when Saffron signs every input', () => {
    const psbt = psbtOf((transaction) => {
      transaction.addInput(input(inscribed))
      transaction.addInput(input(plain))
      addOutput(transaction, keys.ordinals.address, inscribed.value)
      addOutput(transaction, external.segwit, 98_000n)
    })
    const reviewed = review(psbt, [inscribed, plain]).review

    expect(reviewed.possibleParents).toEqual([])
    expect(reviewed.ownNotices).toEqual([])
  })

  it('says nothing of a coin that carries no inscription', () => {
    const psbt = besideAnother(plain, keys.change.address)
    const reviewed = review(psbt, [plain], null, read).review

    expect(reviewed.possibleParents).toEqual([])
    expect(reviewed.ownNotices).toEqual([])
  })
})

// A wallet with lanes protects a coin by its address alone, so an inscription at a payment address
// can go out with a later payment. Send has the user check that address before it moves one there,
// and a site's PSBT that does the same showed only its fee leaving.
describe("the wallet's own inscriptions going to its payment addresses", () => {
  const plain = signableUtxo(38, keys.receive, 100_000n)
  const warning =
    'Your inscription on input 0 goes to one of your payment addresses, where it can go out with a payment'

  function movedTo(recipient: string, coin = inscribed): Uint8Array {
    return psbtOf((transaction) => {
      transaction.addInput(input(coin))
      transaction.addInput(input(plain))
      addOutput(transaction, recipient, coin.value + 99_500n)
    })
  }

  it('warns of one that goes to a payment address, and names it', () => {
    const reviewed = review(movedTo(keys.receive.address), [inscribed, plain]).review

    expect(reviewed.unprotectedInscriptions).toEqual([
      { input: 0, inscriptions: [inscription], inscriptionCount: 1 },
    ])
    expect(reviewed.ownNotices).toEqual([warning])
    expect(reviewed.leavingInscriptions).toEqual([])
    expect(reviewed.leaving).toBe(500n)
  })

  it('warns of one that goes to a change address', () => {
    const reviewed = review(movedTo(keys.change.address), [inscribed, plain]).review

    expect(reviewed.unprotectedInscriptions).toHaveLength(1)
    expect(reviewed.ownNotices).toEqual([warning])
  })

  it('counts every inscription on the coin, not only those it names', () => {
    const ids = Array.from({ length: 20 }, (_, position) => inscriptionId(800 + position))
    const many = walletUtxo(39, keys.ordinals, 546n, { inscriptions: ids, inscriptionCount: 25 })
    const reviewed = review(movedTo(keys.receive.address, many), [many, plain]).review

    expect(reviewed.unprotectedInscriptions).toEqual([
      { input: 0, inscriptions: ids, inscriptionCount: 25 },
    ])
    expect(reviewed.ownNotices).toEqual([
      'Your 25 inscriptions on input 0 go to one of your payment addresses, where they can go out with a payment',
    ])
  })

  it('warns of one already at a payment address that moves to another', () => {
    const carried = walletUtxo(40, keys.secondReceive, 10_000n, { inscriptions: [inscription] })
    const reviewed = review(movedTo(keys.receive.address, carried), [carried, plain]).review

    expect(reviewed.ownNotices).toEqual([warning])
  })

  it('warns that it can get children too, beside an input Saffron doesn’t sign', () => {
    const other = { txid: fakeTxid(53), index: 0 }
    const read = new Map<string, PreviousOutput>([
      [
        `${other.txid}:0`,
        {
          value: 5_000n,
          scriptPubKey: hex.encode(parseAddress(external.taproot, network).scriptPubKey),
          inscriptions: [],
        },
      ],
    ])
    const psbt = psbtOf((transaction) => {
      transaction.addInput(input(inscribed))
      transaction.addInput(other)
      addOutput(transaction, keys.receive.address, inscribed.value)
    })
    const reviewed = review(psbt, [inscribed], null, read).review

    expect(reviewed.ownNotices).toEqual([
      warning,
      "Your inscription on input 0 can get child inscriptions from the inputs you don't sign",
    ])
  })

  it('says nothing of one that goes to the ordinals address', () => {
    const reviewed = review(movedTo(keys.ordinals.address), [inscribed, plain]).review

    expect(reviewed.unprotectedInscriptions).toEqual([])
    expect(reviewed.ownNotices).toEqual([])
  })

  it('says only that one goes to someone else when it does', () => {
    const reviewed = review(movedTo(external.taproot), [inscribed, plain]).review

    expect(reviewed.unprotectedInscriptions).toEqual([])
    expect(reviewed.ownNotices).toEqual(['Your inscription on input 0 goes to someone else'])
  })

  it('says nothing of a coin that carries no inscription', () => {
    const psbt = psbtOf((transaction) => {
      transaction.addInput(input(plain))
      addOutput(transaction, keys.change.address, 99_500n)
    })
    const reviewed = review(psbt, [plain]).review

    expect(reviewed.unprotectedInscriptions).toEqual([])
    expect(reviewed.ownNotices).toEqual([])
  })
})

// A listing commits only to its coin and the output at its index, so it holds in any transaction
// that keeps both. A whole signature over one that counted the coin as someone else's would have
// the wallet pay its own listing's price while the coin went elsewhere.
describe('a coin of this wallet that Saffron isn’t signing', () => {
  const otherScript = parseAddress(external.taproot, network).scriptPubKey
  const otherCoin = { txid: fakeTxid(51), vout: 0, value: 5_000n }
  // The chain, from which Saffron reads every input it doesn't sign.
  const chain = new Map<string, PreviousOutput>([
    [
      outpointOf(inscribed),
      { value: 10_000n, scriptPubKey: inscribed.scriptPubKey, inscriptions: [inscription] },
    ],
    [
      `${otherCoin.txid}:${otherCoin.vout}`,
      { value: otherCoin.value, scriptPubKey: hex.encode(otherScript), inscriptions: [] },
    ],
  ])
  const unsignedCoin = /Input 1 spends a coin of this wallet that Saffron isn't signing/

  // The wallet's listing beside its payment coin, which pays the listing's price back to the
  // wallet, while the listed coin goes to someone else.
  function reusing(): Uint8Array {
    const listing = Transaction.fromPSBT(listed())
    const { finalScriptWitness, ...unsigned } = listing.getInput(0)

    return psbtOf((transaction) => {
      transaction.addInput(input(funding))
      transaction.addInput(unsigned)
      transaction.addInput({
        txid: otherCoin.txid,
        index: otherCoin.vout,
        witnessUtxo: { script: otherScript, amount: otherCoin.value },
      })
      addOutput(transaction, keys.change.address, 49_500n)
      transaction.addOutput(listing.getOutput(0))
      addOutput(transaction, external.taproot, 11_000n)
      if (finalScriptWitness) transaction.updateInput(1, { finalScriptWitness }, true)
    })
  }

  it('refuses a whole signature over a coin of the read that toSignInputs leaves out', () => {
    const site = readSitePsbt({
      psbt: reusing(),
      toSign: [{ index: 0 }],
      coins: [funding, inscribed],
    })

    expect(() => reviewSitePsbt(site, check(chain))).toThrow(unsignedCoin)
  })

  it('refuses one over a coin a mempool spend took out of the read, where its listing holds', () => {
    const psbt = reusing()
    const transaction = Transaction.fromPSBT(psbt)
    const coins = [0, 1, 2].map(
      (index) => transaction.getInput(index).witnessUtxo as { script: Uint8Array; amount: bigint },
    )
    const sighash = transaction.preimageWitnessV1(
      1,
      coins.map(({ script }) => script),
      listingSighash,
      coins.map(({ amount }) => amount),
    )
    const witness = transaction.getInput(1).finalScriptWitness?.[0] as Uint8Array
    const listedKey = hex.decode(inscribed.scriptPubKey).subarray(2)

    expect(schnorr.verify(witness.subarray(0, 64), sighash, listedKey)).toBe(true)
    expect(() => review(psbt, [funding], null, chain)).toThrow(unsignedCoin)
  })

  it('still lists a coin beside one, since a listing commits to nothing else', () => {
    const listing = psbtOf((transaction) => {
      transaction.addInput(input(funding))
      transaction.addInput(input(inscribed, { sighashType: listingSighash }))
      addOutput(transaction, external.segwit, 1_000n)
      addOutput(transaction, keys.receive.address, 50_000n)
    })
    const { review: reviewed } = review(listing, [funding, inscribed], [{ index: 1 }])

    expect(reviewed.listings).toMatchObject([{ input: 1, payment: { output: 1, own: 'receive' } }])
  })
})

// The same holds for a listing another of the user's wallets signed, but a refusal would tell the
// site which coins are the user's, so the window warns instead.
describe("a coin of another of the user's wallets", () => {
  const otherWallets = new Map([[seller.address, 'Savings']])

  // That wallet's listing completed with this wallet's coins: it gets its price, and the site the
  // coin.
  function completing(): Uint8Array {
    const listing = Transaction.fromPSBT(sellerListing())
    const { finalScriptWitness, ...unsigned } = listing.getInput(0)

    return psbtOf((transaction) => {
      transaction.addInput(input(bumps[0] as WalletUtxo))
      transaction.addInput(input(bumps[1] as WalletUtxo))
      transaction.addInput(unsigned)
      transaction.addInput(input(funding))
      addOutput(transaction, keys.receive.address, 1_200n)
      addOutput(transaction, external.taproot, 10_000n)
      transaction.addOutput(listing.getOutput(0))
      addOutput(transaction, keys.change.address, 49_000n)
      if (finalScriptWitness) transaction.updateInput(2, { finalScriptWitness }, true)
    })
  }

  function reviewed(psbt: Uint8Array, wallets: Map<string, string>, coins = [...bumps, funding]) {
    return reviewSitePsbt(readSitePsbt({ psbt, toSign: null, coins }), check(sellerRead, wallets))
  }

  it('warns of it by input and wallet, and still reviews a whole signature', () => {
    expect(reviewed(completing(), otherWallets)).toMatchObject({
      commitment: 'whole',
      fee: 1_000n,
      ownNotices: [
        'Input 2 is a coin of Savings, not signed here; this would complete any listing Savings signed for it',
      ],
    })
  })

  // A site chooses how many inputs there are, so the wallet is named once.
  it('warns once for a wallet, however many of its coins are spent', () => {
    const second = { ...sellerCoin, txid: '7c'.repeat(32) }
    const read = new Map([
      ...sellerRead,
      [outpointOf(second), { ...(sellerRead.get(outpointOf(sellerCoin)) as PreviousOutput) }],
    ])
    const psbt = psbtOf((transaction) => {
      transaction.addInput(input(funding))
      transaction.addInput(input(sellerCoin))
      transaction.addInput(input(second))
      addOutput(transaction, keys.change.address, 99_000n)
    })
    const site = readSitePsbt({ psbt, toSign: null, coins: [funding] })

    expect(reviewSitePsbt(site, check(read, otherWallets)).ownNotices).toEqual([
      '2 inputs are coins of Savings, not signed here; this would complete any listing Savings signed for them',
    ])
  })

  it("says nothing of a stranger's coin", () => {
    expect(reviewed(completing(), new Map([[external.segwit, 'Savings']])).ownNotices).toEqual([])
  })

  it('says nothing beside a listing, which commits to no other input', () => {
    const listing = psbtOf((transaction) => {
      transaction.addInput(input(inscribed, { sighashType: listingSighash }))
      transaction.addInput(input(sellerCoin))
      addOutput(transaction, keys.receive.address, 50_000n)
    })

    expect(reviewed(listing, otherWallets, [inscribed])).toMatchObject({
      commitment: 'listing',
      ownNotices: [],
    })
  })
})

describe('an output that only reads like one of the wallet’s addresses', () => {
  const plain = signableUtxo(41, keys.receive, 100_000n)

  it('is no address of the wallet, so what it takes leaves', () => {
    const psbt = uncheckedPsbtOf((transaction) => {
      transaction.addInput(input(plain))
      transaction.addOutput({ script: pushedAnotherWay(keys.receive.address), amount: 99_000n })
    })
    const { review: reviewed } = review(psbt, [plain])

    expect(reviewed.outputs[0]).toMatchObject({ address: null, own: null })
    expect(reviewed.leaving).toBe(100_000n)
  })

  it('blocks an inscription of Saffron’s landing there', () => {
    const psbt = uncheckedPsbtOf((transaction) => {
      transaction.addInput(input(inscribed))
      transaction.addInput(input(plain))
      transaction.addOutput({
        script: pushedAnotherWay(keys.ordinals.address),
        amount: inscribed.value,
      })
      addOutput(transaction, keys.change.address, 99_000n)
    })

    expect(() => review(psbt, [inscribed, plain])).toThrow(AssetAtRiskError)
  })

  it('refuses a listing it would pay', () => {
    const listing = uncheckedPsbtOf((transaction) => {
      transaction.addInput(input(inscribed, { sighashType: listingSighash }))
      transaction.addOutput({ script: pushedAnotherWay(keys.receive.address), amount: 50_000n })
    })

    expect(() => review(listing, [inscribed])).toThrow(/output 0, which has no address/)
  })
})
