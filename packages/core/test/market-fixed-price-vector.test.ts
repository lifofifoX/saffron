// Serialized by Ord.net's production listing, recovery and purchase transaction builders.
// All key scalars, outpoints and chain values below belong to this offline vector.
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js'
import { base64, hex } from '@scure/base'
import { p2tr, p2wpkh, SigHash, Transaction } from '@scure/btc-signer'
import { RawPSBTV2 } from '@scure/btc-signer/psbt.js'
import { taprootTweakPrivKey } from '@scure/btc-signer/utils.js'
import { describe, expect, it } from 'vitest'
import {
  type MarketPackage,
  type MarketPackageContext,
  networks,
  outpointOf,
  type PreviousOutput,
  prepareMarketPackage,
  reviewMarketPackage,
  signMarketPackage,
  type WalletUtxo,
} from '../src'
import vector from './vectors/market-fixed-price.json'
import { fakeTxid, inscriptionId } from './wallet-fixtures'

function key(scalar: number) {
  const secret = hex.decode(fakeTxid(scalar))
  const publicKey = secp256k1.getPublicKey(secret, true)
  return {
    secret,
    publicKey: hex.encode(publicKey),
    ordinal: p2tr(schnorr.getPublicKey(secret)),
    payment: p2wpkh(publicKey),
  }
}

const seller = key(1),
  anchor = key(3),
  payout = key(4),
  buyer = key(5),
  funding = key(6),
  change = key(7)
const asset = inscriptionId(101)
const roots = new Map<string, PreviousOutput>([
  [
    outpointOf({ txid: fakeTxid(101), vout: 0 }),
    { value: 550n, scriptPubKey: hex.encode(seller.ordinal.script), inscriptions: [asset] },
  ],
  [
    outpointOf({ txid: fakeTxid(102), vout: 0 }),
    { value: 330n, scriptPubKey: hex.encode(anchor.payment.script), inscriptions: [] },
  ],
  [
    outpointOf({ txid: fakeTxid(103), vout: 0 }),
    { value: 330n, scriptPubKey: hex.encode(anchor.payment.script), inscriptions: [] },
  ],
  [
    outpointOf({ txid: fakeTxid(104), vout: 0 }),
    { value: 190000n, scriptPubKey: hex.encode(funding.payment.script), inscriptions: [] },
  ],
])

function asPsbtV2(encoded: string, flags?: number): string {
  const original = Transaction.fromPSBT(base64.decode(encoded))
  const v2 = RawPSBTV2.decode(original.toPSBT(2))
  if (flags === undefined) delete v2.global.txModifiable
  else v2.global.txModifiable = flags
  return base64.encode(RawPSBTV2.encode(v2))
}

describe('interoperability with serialized Ord.net fixed-price packages', () => {
  for (const kind of ['listing', 'purchase'] as const) {
    const formats = ['original', 'with PSBTv2']
    if (kind === 'purchase') formats.push('with the seller signature')
    it.each(formats)(`reviews and signs the ${kind} package (%s)`, (format) => {
      const listing = kind === 'listing'
      const signer = listing ? seller : funding
      const source = listing ? seller.ordinal : funding.payment
      const ordinalsAddress = listing ? seller.ordinal.address : buyer.ordinal.address
      const paymentAddress = listing ? payout.payment.address : change.payment.address
      const ownCoin: WalletUtxo = {
        txid: fakeTxid(listing ? 101 : 104),
        vout: 0,
        value: listing ? 550n : 190000n,
        spend: {
          kind: 'key',
          path: 'm',
          publicKey: signer.publicKey,
          scriptType: listing ? 'p2tr' : 'p2wpkh',
        },
        address: source.address,
        scriptPubKey: hex.encode(source.script),
        role: listing ? 'ordinals' : 'receive',
        confirmations: 10,
        lockStartTime: null,
        indexed: true,
        inscriptions: listing ? [asset] : [],
        inscriptionCount: listing ? 1 : 0,
      }
      const context: MarketPackageContext = {
        network: networks.mainnet,
        coins: [ownCoin],
        previousOutputs: roots,
        lockedOutpoints: new Set(),
        tipHeight: 1000,
        tipMedianTime: 1700000000,
        ordinalsAddress,
        paymentAddresses: [paymentAddress],
        ownAddress: (address) =>
          address === ordinalsAddress
            ? { role: 'ordinals', index: 0, used: true }
            : address === paymentAddress || address === source.address
              ? { role: 'receive', index: 0, used: address === source.address }
              : null,
      }
      const request: MarketPackage =
        kind === 'listing'
          ? { ...vector.listing, version: 1, kind }
          : { ...vector.purchase, version: 1, kind }
      if (format === 'with the seller signature') {
        const sale = Transaction.fromPSBT(base64.decode(vector.listing.psbts[1] as string))
        sale.signIdx(taprootTweakPrivKey(seller.secret), 0, [SigHash.SINGLE_ANYONECANPAY])
        const { tapScriptSig = [] } = sale.getInput(0)
        expect(tapScriptSig).toHaveLength(1)
        const settlement = Transaction.fromPSBT(base64.decode(request.psbts[0] as string))
        settlement.updateInput(2, { tapScriptSig })
        request.psbts = [base64.encode(settlement.toPSBT())]
      }
      if (format === 'with PSBTv2') {
        // Keep the listing transfer in v0, permit changes to the sale, and omit the
        // recovery's optional flags. Its producer grants no permission to add inputs.
        request.psbts = request.psbts.map((psbt, position) =>
          listing && position === 0 ? psbt : asPsbtV2(psbt, position === 2 ? undefined : 3),
        )
      }
      expect(prepareMarketPackage(request).rootOutpoints).toHaveLength(listing ? 2 : 4)
      const review = reviewMarketPackage(request, context)
      expect(review.assets.map((item) => item.inscriptions)).toEqual([[asset]])
      expect(review.paymentDestinations).toEqual([paymentAddress])
      const signed = signMarketPackage(review, new Map([[signer.publicKey, signer.secret]]))
      signed.forEach((encoded, position) => {
        const original = Transaction.fromPSBT(base64.decode(request.psbts[position] as string))
        const signedTx = Transaction.fromPSBT(base64.decode(encoded))
        expect(signedTx.unsignedTx).toEqual(original.unsignedTx)
        expect(signedTx.opts.PSBTVersion).toBe(original.opts.PSBTVersion)
        if (original.opts.PSBTVersion === 2) {
          const flags = RawPSBTV2.decode(base64.decode(encoded)).global.txModifiable
          if (!listing)
            expect(flags).toBe(0) // The buyer's ALL commits all inputs and outputs.
          else if (position === 1)
            expect(flags).toBe(5) // Input additions and SINGLE pairing.
          else expect(flags).toBeUndefined()
        }
        if (!listing) {
          expect(signedTx.getInput(signedTx.inputsLength - 1).partialSig).toHaveLength(1)
          expect(signedTx.getInput(2).tapScriptSig).toEqual(original.getInput(2).tapScriptSig)
        } else if (position === 1) expect(signedTx.getInput(0).tapScriptSig).toHaveLength(1)
        else expect(signedTx.getInput(0).tapKeySig).toBeDefined()
      })
      if (listing)
        expect(review.payouts).toEqual([{ address: payout.payment.address, value: 99550n }])
      else expect(review.assets[0]?.address).toBe(buyer.ordinal.address)
    })
  }
})
