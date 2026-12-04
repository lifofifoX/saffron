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

type Parent = {
  position: number
  tx: PsbtParent
  untraceable?: Set<number>
  verifiedUnpublished?: true
}
type Review = {
  review: SitePsbtReview
  site: SitePsbt
  previousOutputs: ReadonlyMap<string, PreviousOutput>
}
export type BatchOutput = {
  parent: Parent
  vout: number
  previous: PreviousOutput
  coin?: WalletUtxo
}

// Keep independent PSBTs together so their chain reads are still shared. At a dependent
// input, finish reviewing the preceding group before deriving any coins from its outputs.
export async function reviewChainedPsbts<T extends { psbt: Uint8Array }, R extends Review>(
  requests: readonly T[],
  network: WalletNetwork,
  addresses: WalletAddresses,
  ownAddress: (address: string) => OwnAddress | null,
  pending: ReadonlySet<string>,
  walletCoins: ReadonlyMap<string, WalletUtxo>,
  reviewGroup: (
    group: readonly T[],
    batchOutputs: ReadonlyMap<string, BatchOutput>,
  ) => Promise<R[]>,
): Promise<R[]> {
  const batchOutputs = new Map<string, BatchOutput>()
  if (requests.length === 1) return reviewGroup(requests, batchOutputs)

  const parents = new Map<string, Parent>()
  const reviews: R[] = []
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
      if (walletCoins.has(point) || batchOutputs.has(point)) continue

      if (parent.position >= start) {
        reviews.push(...(await reviewGroup(requests.slice(start, position), batchOutputs)))
        start = position
      }
      const result = reviews[parent.position]
      if (!result) throw new Error('The parent PSBT has not been reviewed.')
      const { review, site, previousOutputs } = result
      const output = review.outputs[vout]
      const raw = parent.tx.outputs[vout]
      if (!output || !raw) continue
      const owner = output.address && ownAddress(output.address)
      if (!parent.untraceable && review.commitment === 'whole') {
        const indexed = new Set(
          site.signing.filter(({ coin }) => coin.indexed).map(({ index }) => index),
        )
        parent.untraceable = untraceableChainedOutputs(
          review,
          (input) =>
            input.inscriptions !== null &&
            (input.signs
              ? indexed.has(input.index) || !!batchOutputs.get(input.outpoint)?.coin
              : previousOutputs.has(input.outpoint)),
        )
      }
      const traced = parent.untraceable && !parent.untraceable.has(vout)
      const previous: PreviousOutput = {
        value: output.value,
        scriptPubKey: hex.encode(raw.script),
        inscriptions: traced ? output.inscriptions : null,
        inscriptionCount: traced ? output.inscriptionCount : 0,
      }
      const batch: BatchOutput = { parent, vout, previous }
      batchOutputs.set(point, batch)
      if (!owner) continue

      if (!parent.verifiedUnpublished) {
        if ([...previousOutputs.values()].some((previous) => previous.unpublished))
          throw new Error('A chained parent spends an unverified unpublished input.')
        verifyPsbtParent(parent.tx, review, networks[network])
        const { esplora } = await chainClients(network)
        if (await esplora.transaction(id).catch(rethrowAsChainRead))
          throw new Error(
            'This published parent output is missing from the wallet’s available coins.',
          )
        parent.verifiedUnpublished = true
      }
      if (!traced) throw new Error('Saffron cannot trace the inscriptions in this chained output.')
      const key =
        owner.role === 'ordinals'
          ? addresses.ordinals(owner.index)
          : addresses.payment(owner.role, owner.index)
      batch.coin = {
        ...key,
        txid: id,
        vout,
        value: output.value,
        scriptPubKey: previous.scriptPubKey,
        confirmations: 0,
        lockStartTime: null,
        indexed: false,
        inscriptions: output.inscriptions,
        inscriptionCount: output.inscriptionCount,
      }
    }
    if (position + 1 < requests.length) {
      const tx = psbtParent(
        transaction,
        (point) => walletCoins.get(point) ?? batchOutputs.get(point)?.coin,
        networks[network],
      )
      parents.set(tx.txid, { position, tx })
    }
  }
  reviews.push(...(await reviewGroup(requests.slice(start), batchOutputs)))
  return reviews
}
