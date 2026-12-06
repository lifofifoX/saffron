import { hex } from '@scure/base'
import { SigHash, type Transaction } from '@scure/btc-signer'
import { addressOfScript } from '../addresses/script-address'
import { outpointOf } from '../utxos/types'
import { maximumInscriptionsPerCoin } from '../utxos/wallet-coin'
import {
  isFreshPayment,
  type MarketPackageContext,
  type MarketPackageReview,
  type MarketSigner,
  marketEntry,
  marketFee,
  marketOutpoint,
  marketOutputs,
  marketPayout,
  marketRoot,
  marketWitness,
  ordinarySigner,
  requireMarket,
} from './market-check'
import { nativeMarketInput, readMarketTransfer, requireParentInput } from './market-transfer'
import { marketTransactionWarnings, marketTransferWarnings } from './market-warnings'
import { createInputUpdateCache } from './psbt'

export function purchaseLayout(settlement: Transaction, anchor: number, transferCount: number) {
  const firstAsset = anchor + 1
  const firstFunding = firstAsset + transferCount

  requireMarket(
    settlement.inputsLength > firstFunding && settlement.outputsLength >= firstFunding,
    'Purchase settlement does not cover its listing inputs and payouts',
  )

  return { anchor, firstAsset, firstFunding }
}

export function checkMarketPurchase(
  parents: Transaction[],
  settlement: Transaction,
  context: MarketPackageContext,
  expectedSpendSats: number | undefined,
) {
  const walletCoins = new Map(context.coins.map((coin) => [outpointOf(coin), coin]))
  const keyCache = createInputUpdateCache()
  const transfers = parents.map((parent) => readMarketTransfer(parent, context, false, walletCoins))
  const assets = transfers.flatMap((transfer) => transfer.assets)
  const warnings = marketTransferWarnings(transfers)
  const { anchor, firstAsset, firstFunding } = purchaseLayout(
    settlement,
    assets.length,
    transfers.length,
  )

  const outputs = marketOutputs(settlement, context.network)
  let returned = 0
  let leading = 0n

  // The returns and purchase anchor cover only output zero. Each following original
  // carrier consequently starts at the same offset in the buyer's receipt group.
  for (const transfer of transfers) {
    for (let vout = 1; vout < transfer.outputs.length; vout += 1) {
      requireParentInput(settlement, returned, transfer, vout)
      leading += marketEntry(transfer.outputs, vout).value
      returned += 1
    }
  }

  const purchaseAnchor = marketRoot(context, marketOutpoint(settlement, anchor))

  marketWitness(settlement, anchor, purchaseAnchor)

  const anchorScript = hex.decode(purchaseAnchor.scriptPubKey)
  const anchorAddress = addressOfScript(anchorScript, context.network)

  requireMarket(
    anchorAddress &&
      nativeMarketInput(anchorScript) &&
      !context.ownAddress(anchorAddress) &&
      !purchaseAnchor.inscriptions?.length,
    'Purchase anchor must be an outside native SegWit coin without known inscriptions',
  )
  leading += purchaseAnchor.value
  requireMarket(
    marketEntry(outputs, 0).value === leading,
    'Purchase output zero would shift inscription ranges',
  )

  for (const [position, transfer] of transfers.entries()) {
    const index = firstAsset + position

    requireParentInput(settlement, index, transfer, 0)

    const assetInput = settlement.getInput(index)
    const payout = marketEntry(outputs, index)

    requireMarket(
      payout.address &&
        (assetInput.finalScriptWitness?.length ||
          (assetInput.sighashType === SigHash.SINGLE_ANYONECANPAY &&
            assetInput.tapLeafScript?.length === 1)),
      'The purchase lacks a paired seller payout',
    )
    if (payout.value === 0n) warnings.push(`Seller payout ${position + 1} is zero.`)
  }

  for (const [position, asset] of assets.entries()) {
    const receipt = marketEntry(outputs, position + 1)

    requireMarket(
      receipt.address === context.ordinalsAddress && receipt.value === asset.value,
      'A purchase must deliver every full inscription carrier to the protected address in order',
    )
  }

  requireMarket(
    !walletCoins.has(marketOutpoint(settlement, anchor)),
    'Purchase anchor belongs to this wallet',
  )

  const signers: MarketSigner[] = []
  let funding = 0n

  for (let index = firstFunding; index < settlement.inputsLength; index += 1) {
    const point = marketOutpoint(settlement, index)
    const coin = walletCoins.get(point)
    const root = marketRoot(context, point)

    requireMarket(
      coin &&
        coin.spend.kind === 'key' &&
        !context.lockedOutpoints.has(point) &&
        root.value === coin.value &&
        root.scriptPubKey === coin.scriptPubKey,
      'Purchase funding must be a verified, unlocked coin of this wallet',
    )
    const inscriptions = root.inscriptions?.length ? root.inscriptions : coin.inscriptions
    const count = Math.max(inscriptions.length, coin.inscriptionCount)

    if (count > 0) {
      const ids = inscriptions.slice(0, maximumInscriptionsPerCoin).join(', ')
      warnings.push(
        `Funding coin ${point} carries ${count} inscription${count === 1 ? '' : 's'}. This purchase can transfer them or spend them as fees. ${ids}`.trimEnd(),
      )
    } else if (coin.role === 'ordinals') {
      warnings.push(`Funding coin ${point} spends ${coin.value} SATS from your protected address.`)
    }
    signers.push(ordinarySigner(settlement, index, coin, context, keyCache))
    funding += coin.value
  }

  const quotedChange = context.paymentAddresses[0]
  const lastOutput = marketEntry(outputs, -1)
  const hasChange =
    expectedSpendSats !== undefined &&
    funding > expectedSpendSats &&
    outputs.length > firstFunding &&
    quotedChange !== undefined &&
    lastOutput.address === quotedChange &&
    isFreshPayment(context, quotedChange)
  const spend = funding - (hasChange ? lastOutput.value : 0n)

  requireMarket(
    expectedSpendSats !== undefined && spend === BigInt(expectedSpendSats),
    'The wallet spend differs from the purchase quote',
  )

  const carrier = assets.reduce((sum, asset) => sum + asset.value, 0n)
  const settlementFee = marketFee(settlement.inputsLength, leading + carrier + funding, outputs)
  const fee = transfers.reduce((sum, transfer) => sum + transfer.fee, settlementFee.fee)
  const size = transfers.reduce((sum, transfer) => sum + transfer.size, settlementFee.size)
  const review: MarketPackageReview = {
    kind: 'purchase',
    warnings: [...warnings, ...marketTransactionWarnings(settlement, 'Settlement', settlementFee)],
    signingCoins: signers.map(({ coin }) => coin),
    assets: assets.map((asset) => ({ ...asset, address: context.ordinalsAddress })),
    outputs,
    payouts: outputs.slice(firstAsset, firstFunding).map(marketPayout),
    paymentDestinations: hasChange ? [quotedChange] : [],
    changeOutputIndex: hasChange ? outputs.length - 1 : null,
    fee,
    feeRate: Number(fee) / size,
    leaving: spend,
  }

  return { review, signing: [{ transaction: settlement, signers }] }
}
