import { hex } from '@scure/base'
import { OutScript, p2tr, p2tr_ms, SigHash, type Transaction } from '@scure/btc-signer'
import { equalBytes } from '@scure/btc-signer/utils.js'
import { toXOnlyPublicKey } from '../addresses/taproot'
import { outpointOf, type WalletUtxo } from '../utxos/types'
import {
  checkInputFields,
  isFreshPayment,
  type MarketPackageContext,
  type MarketPackageReview,
  type MarketSigner,
  type MarketTransfer,
  marketEntry,
  marketOutputs,
  marketPayout,
  ordinarySigner,
  requireMarket,
} from './market-check'
import { readMarketTransfer, requireParentInput, sameBytes } from './market-transfer'
import { marketTransactionWarnings, marketTransferWarnings } from './market-warnings'
import { createInputUpdateCache } from './psbt'

function passthroughPolicy(
  settlement: Transaction,
  index: number,
  coin: WalletUtxo,
  transfer: MarketTransfer,
  tweakedByKey: Map<string, Uint8Array>,
) {
  const input = settlement.getInput(index)

  checkInputFields(settlement, index, ['tapLeafScript', 'tapScriptSig'])
  requireMarket(
    input.sighashType === SigHash.SINGLE_ANYONECANPAY && input.tapLeafScript?.length === 1,
    'A sale must commit its inscription to its paired payout with the two-key leaf',
  )

  const [control, leaf] = marketEntry(input.tapLeafScript, 0)

  requireMarket(
    leaf.at(-1) === 0xc0 && control.merklePath.length === 0,
    'Unexpected sale Taproot tree',
  )

  const script = leaf.subarray(0, -1)
  const parsed = OutScript.decode(script)

  requireMarket(coin.spend.kind === 'key', 'Missing listing key')

  let seller = tweakedByKey.get(coin.spend.publicKey)

  if (!seller) {
    seller = p2tr(toXOnlyPublicKey(hex.decode(coin.spend.publicKey))).tweakedPubkey
    tweakedByKey.set(coin.spend.publicKey, seller)
  }

  requireMarket(
    parsed.type === 'tr_ms' &&
      parsed.m === 2 &&
      parsed.pubkeys.length === 2 &&
      sameBytes(parsed.pubkeys[0], seller) &&
      !sameBytes(parsed.pubkeys[1], seller),
    'Unexpected sale signing policy',
  )

  const canonical = p2tr_ms(2, parsed.pubkeys).script

  requireMarket(equalBytes(script, canonical), 'Unexpected sale script encoding')

  const payment = p2tr(seller, { script: canonical }, undefined, true)
  const expectedControl = payment.tapLeafScript?.[0]?.[0]

  requireMarket(expectedControl, 'Missing listing control block')
  requireMarket(
    control.version === expectedControl.version &&
      sameBytes(control.internalKey, seller) &&
      hex.encode(payment.script) === marketEntry(transfer.outputs, 0).script,
    'Sale control block does not open the reviewed listing output',
  )

  return payment
}

export function checkMarketListing(
  parents: Transaction[],
  sale: Transaction,
  recovery: Transaction,
  context: MarketPackageContext,
) {
  const walletCoins = new Map(context.coins.map((coin) => [outpointOf(coin), coin]))
  const paymentSet = new Set(context.paymentAddresses)
  const keyCache = createInputUpdateCache()
  const tweakedByKey = new Map<string, Uint8Array>()
  const transfers = parents.map((parent) => readMarketTransfer(parent, context, true, walletCoins))
  const count = transfers.length
  const warnings = marketTransferWarnings(transfers)

  requireMarket(
    sale.inputsLength === count && sale.outputsLength === count && recovery.inputsLength === count,
    'Listing sale and recovery must cover every transfer exactly once',
  )

  const assets = transfers.flatMap((transfer) => transfer.assets)

  requireMarket(
    recovery.outputsLength === assets.length,
    'Listing recovery must return every inscription carrier',
  )

  const saleOutputs = marketOutputs(sale, context.network)
  const recoveryOutputs = marketOutputs(recovery, context.network)
  const saleSigners: MarketSigner[] = []
  const recoverySigners: MarketSigner[] = []
  const signing = transfers.map((transfer) => ({
    transaction: transfer.transaction,
    signers: transfer.coins.map((coin, index) =>
      ordinarySigner(transfer.transaction, index, coin, context, keyCache),
    ),
  }))
  const outputs = transfers.map((transfer, index) => {
    const coin = marketEntry(transfer.coins, 0)

    requireParentInput(sale, index, transfer, 0)
    requireParentInput(recovery, index, transfer, 0)

    const policy = passthroughPolicy(sale, index, coin, transfer, tweakedByKey)
    const output = marketEntry(saleOutputs, index)

    requireMarket(
      output.address && isFreshPayment(context, output.address, paymentSet),
      'A listing must pay a fresh wallet address',
    )
    const carrier = marketEntry(transfer.outputs, 0).value
    if (output.value <= carrier) {
      warnings.push(
        `Listing ${index + 1} is priced at ${output.value} SATS for a ${carrier} SATS coin.`,
      )
    }
    saleSigners.push({ index, coin, path: 'sale', sighash: SigHash.SINGLE_ANYONECANPAY })

    const input = recovery.getInput(index)

    checkInputFields(recovery, index, ['tapInternalKey', 'tapMerkleRoot'])
    requireMarket(
      input.sighashType === SigHash.ALL_ANYONECANPAY &&
        sameBytes(input.tapInternalKey, policy.tapInternalKey) &&
        sameBytes(input.tapMerkleRoot, policy.tapMerkleRoot),
      'Unexpected listing recovery key or sighash',
    )
    recoverySigners.push({ index, coin, path: 'recovery', sighash: SigHash.ALL_ANYONECANPAY })

    return output
  })
  const payouts = outputs.map(marketPayout)
  const destinations = payouts.map((payout) => payout.address)

  requireMarket(
    new Set(destinations).size === destinations.length,
    'Each listing must have its own fresh payout address',
  )

  for (const [position, asset] of assets.entries()) {
    const output = marketEntry(recoveryOutputs, position)

    requireMarket(
      output.address === context.ordinalsAddress && output.value === asset.value,
      'Recovery changes an inscription carrier or its destination',
    )
  }

  signing.push(
    { transaction: sale, signers: saleSigners },
    { transaction: recovery, signers: recoverySigners },
  )

  const fee = transfers.reduce((sum, transfer) => sum + transfer.fee, 0n)
  const review: MarketPackageReview = {
    kind: 'listing',
    warnings: [
      ...warnings,
      ...marketTransactionWarnings(sale, 'Sale'),
      ...marketTransactionWarnings(recovery, 'Recovery'),
    ],
    signingCoins: transfers.flatMap((transfer) => transfer.coins),
    assets,
    payouts,
    paymentDestinations: destinations,
    changeOutputIndex: null,
    outputs,
    fee,
    feeRate: Number(fee) / transfers.reduce((sum, transfer) => sum + transfer.size, 0),
    leaving: 0n,
  }

  return { review, signing }
}
