import { hex } from '@scure/base'
import { OutScript, type Transaction } from '@scure/btc-signer'
import { equalBytes } from '@scure/btc-signer/utils.js'
import { addressOfScript } from '../addresses/script-address'
import { outpointOf, type WalletUtxo } from '../utxos/types'
import {
  type MarketPackageContext,
  type MarketTransfer,
  marketEntry,
  marketFee,
  marketOutpoint,
  marketOutputs,
  marketRoot,
  marketWitness,
  requireMarket,
} from './market-check'

// A native witness input keeps the same transaction ID when its witness is completed.
export function nativeMarketInput(script: Uint8Array): boolean {
  const { type } = OutScript.decode(script)
  return type === 'tr' || type === 'wpkh' || type === 'wsh'
}

export function readMarketTransfer(
  transaction: Transaction,
  context: MarketPackageContext,
  listing: boolean,
  coins: ReadonlyMap<string, WalletUtxo> = new Map(
    context.coins.map((coin) => [outpointOf(coin), coin]),
  ),
): MarketTransfer {
  const count = transaction.outputsLength - 1
  const result: Pick<MarketTransfer, 'assets' | 'coins' | 'outputs'> = {
    assets: [],
    coins: [],
    outputs: marketOutputs(transaction, context.network),
  }
  let total = 0n

  for (let index = 0; index < transaction.inputsLength; index += 1) {
    const outpoint = marketOutpoint(transaction, index)
    const root = marketRoot(context, outpoint)
    const inscriptions = root.inscriptions
    const script = hex.decode(root.scriptPubKey)
    const address = addressOfScript(script, context.network)

    requireMarket(address, 'A listing transfer has an unsupported input')

    const coin = coins.get(outpoint)

    total += root.value

    if (listing) marketWitness(transaction, index, root)

    if (index < count) {
      requireMarket(
        nativeMarketInput(script) &&
          root.value > 0n &&
          !root.unconfirmed &&
          inscriptions &&
          inscriptions.length > 0,
        'A listing transfer must start with confirmed inscription coins',
      )
      result.assets.push({
        outpoint,
        address,
        value: root.value,
        inscriptions: [...inscriptions],
      })

      if (listing) {
        const inscriptionSet = inscriptions.length > 4 ? new Set(inscriptions) : null

        requireMarket(
          coin &&
            coin.role === 'ordinals' &&
            coin.address === context.ordinalsAddress &&
            coin.address === address &&
            coin.scriptPubKey === root.scriptPubKey &&
            coin.value === root.value &&
            coin.inscriptionCount === inscriptions.length &&
            coin.inscriptions.every((id) =>
              inscriptionSet ? inscriptionSet.has(id) : inscriptions.includes(id),
            ) &&
            coin.spend.kind === 'key' &&
            coin.spend.scriptType === 'p2tr' &&
            !context.lockedOutpoints.has(outpoint),
          'A listing can spend only unlocked, confirmed inscriptions at the current protected address',
        )
        result.coins.push(coin)
      }
    } else {
      requireMarket(
        !inscriptions?.length && nativeMarketInput(script),
        'A listing anchor must be a native SegWit coin without known inscriptions',
      )

      const returned = marketEntry(result.outputs, index - count + 1)

      requireMarket(
        returned.address === address && returned.value <= root.value,
        'Listing anchor value must return to its original script',
      )
    }

    if (!listing || index >= count) {
      requireMarket(
        !coin && !context.ownAddress(address),
        'An outside listing input belongs to this wallet',
      )
    }
  }

  const first = marketEntry(result.outputs, 0)

  requireMarket(
    OutScript.decode(hex.decode(first.script)).type === 'tr' &&
      first.address &&
      first.value === result.assets.reduce((sum, asset) => sum + asset.value, 0n),
    'Listing transfer does not preserve its full inscription ranges',
  )

  const { fee, size } = marketFee(transaction.inputsLength, total, result.outputs)

  return { ...result, transaction, txid: transaction.id, fee, size }
}

export function requireParentInput(
  transaction: Transaction,
  index: number,
  transfer: MarketTransfer,
  vout: number,
) {
  requireMarket(
    marketOutpoint(transaction, index) === outpointOf({ txid: transfer.txid, vout }),
    'Market transaction names the wrong parent output',
  )

  const output = marketEntry(transfer.outputs, vout)

  marketWitness(transaction, index, { value: output.value, scriptPubKey: output.script })
}

export function sameBytes(actual: Uint8Array | undefined, expected: Uint8Array | undefined) {
  return actual !== undefined && expected !== undefined && equalBytes(actual, expected)
}
