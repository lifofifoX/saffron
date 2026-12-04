import {
  networks,
  type OwnAddress,
  type PreviousOutput,
  type PsbtParent,
  psbtParent,
  readPsbt,
  type SitePsbt,
  type SitePsbtReview,
  untraceableChainedOutputs,
  verifyPsbtParent,
  type WalletUtxo,
} from '@saffron/core'
import { hex } from '@scure/base'
import type { WalletNetwork } from '../../shared/wallet-types'
import { chainClients } from './chain-clients'
import { rethrowAsChainRead } from './site-sync'
import type { WalletAddresses } from './wallet-addresses'

type Parent = { position: number; tx: PsbtParent }
type Review = {
  review: SitePsbtReview
  site: SitePsbt
  previousOutputs: ReadonlyMap<string, PreviousOutput>
}
export type BatchCoin = { coin: WalletUtxo; position: number }

// Keep independent PSBTs together so their chain reads are still shared. At a dependent
// input, finish reviewing the preceding group before deriving any coins from its outputs.
export async function reviewChainedPsbts<T extends { psbt: Uint8Array }, R extends Review>(
  requests: readonly T[],
  network: WalletNetwork,
  addresses: WalletAddresses,
  ownAddress: (address: string) => OwnAddress | null,
  pending: ReadonlySet<string>,
  walletPoints: ReadonlySet<string>,
  reviewGroup: (group: readonly T[], batchCoins: ReadonlyMap<string, BatchCoin>) => Promise<R[]>,
): Promise<R[]> {
  const batchCoins = new Map<string, BatchCoin>()
  if (requests.length === 1) return reviewGroup(requests, batchCoins)

  const parents = new Map<string, Parent>()
  const reviews: R[] = []
  const untraceable = new Map<Parent, Set<number>>()
  let start = 0
  for (const [position, request] of requests.entries()) {
    const transaction = readPsbt(request.psbt)
    for (let index = 0; index < transaction.inputsLength; index++) {
      const { txid, index: vout } = transaction.getInput(index)
      if (!txid || vout === undefined) continue
      const id = hex.encode(txid)
      const parent = parents.get(id)
      if (!parent) continue
      const point = `${id}:${vout}`
      if (pending.has(point))
        throw new Error('This chained output was already spent by this wallet.')
      if (walletPoints.has(point) || batchCoins.has(point)) continue

      if (parent.position >= start) {
        reviews.push(...(await reviewGroup(requests.slice(start, position), batchCoins)))
        start = position
      }
      const result = reviews[parent.position]
      if (!result) throw new Error('The parent PSBT has not been reviewed.')
      const { review, site, previousOutputs } = result
      const output = review.outputs[vout]
      const raw = parent.tx.outputs[vout]
      if (!output?.address || !raw) continue
      const owner = ownAddress(output.address)
      if (!owner) continue
      let ambiguous = untraceable.get(parent)
      if (!ambiguous) {
        if ([...previousOutputs.values()].some((previous) => previous.unpublished))
          throw new Error('A chained parent spends an unverified unpublished input.')
        verifyPsbtParent(parent.tx, review, networks[network])
        const { esplora } = await chainClients(network)
        if (await esplora.transaction(id).catch(rethrowAsChainRead))
          throw new Error(
            'This published parent output is missing from the wallet’s available coins.',
          )
        const indexed = new Set(
          site.signing.filter(({ coin }) => coin.indexed).map(({ index }) => index),
        )
        ambiguous = untraceableChainedOutputs(
          review,
          (input) =>
            input.inscriptions !== null &&
            (batchCoins.has(input.outpoint) ||
              (input.signs ? indexed.has(input.index) : previousOutputs.has(input.outpoint))),
        )
        untraceable.set(parent, ambiguous)
      }
      if (ambiguous.has(vout))
        throw new Error('Saffron cannot trace the inscriptions in this chained output.')
      const key =
        owner.role === 'ordinals'
          ? addresses.ordinals(owner.index)
          : addresses.payment(owner.role, owner.index)
      batchCoins.set(point, {
        position: parent.position,
        coin: {
          ...key,
          txid: id,
          vout,
          value: output.value,
          scriptPubKey: hex.encode(raw.script),
          previousTransactionHex: parent.tx.rawHex,
          confirmations: 0,
          lockStartTime: null,
          indexed: false,
          inscriptions: output.inscriptions,
          inscriptionCount: output.inscriptionCount,
        },
      })
    }
    if (position + 1 < requests.length) {
      const tx = psbtParent(transaction)
      parents.set(tx.txid, { position, tx })
    }
  }
  reviews.push(...(await reviewGroup(requests.slice(start), batchCoins)))
  return reviews
}
