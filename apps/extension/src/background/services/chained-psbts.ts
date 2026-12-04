import {
  addressOfScript,
  maximumInscriptionsPerCoin,
  networks,
  type OwnAddress,
  type PreviousOutput,
  type PsbtParent,
  psbtParent,
  psbtParentProblem,
  readPsbt,
  type SitePsbt,
  type SitePsbtReview,
  signsAllInputs,
  type ToSignInput,
  untraceableChainedOutputs,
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
  published?: boolean
}
type Review = {
  review: SitePsbtReview
  site: SitePsbt
  previousOutputs: ReadonlyMap<string, PreviousOutput>
}
export type BatchOutput = {
  parent: Parent
  previous: PreviousOutput
  coin?: WalletUtxo
}

// Keep independent PSBTs together so their chain reads are still shared. At a dependent
// input, finish reviewing the preceding group before deriving any coins from its outputs.
export async function reviewChainedPsbts<
  T extends { psbt: Uint8Array; toSign: readonly ToSignInput[] | null },
  R extends Review,
>(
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
    const inputs = Array.from({ length: transaction.inputsLength }, (_, index) => {
      const { txid, index: vout, sighashType } = transaction.getInput(index)
      const id = txid ? hex.encode(txid) : ''
      return { index, id, vout, point: `${id}:${vout}`, parent: parents.get(id), sighashType }
    })
    // With ANYONECANPAY on every requested signature, other inputs are optional.
    const requested =
      request.toSign ??
      inputs.filter(({ point, parent, vout }) => {
        if (walletCoins.has(point) || batchOutputs.get(point)?.coin) return true
        if (!parent || vout === undefined || pending.has(point)) return false
        const output = parent.tx.outputs[vout]
        const address = output && addressOfScript(output.script, networks[network])
        return address && ownAddress(address)
      })
    const committedIndexes = requested.every(({ index }) => {
      const sighash = inputs[index]?.sighashType
      return sighash !== undefined && !signsAllInputs(sighash)
    })
      ? new Set(requested.map(({ index }) => index))
      : null
    for (const { index, vout, id, point, parent } of inputs) {
      if (!parent || vout === undefined) continue
      const required = !committedIndexes || committedIndexes.has(index)
      if (pending.has(point)) {
        if (!required) continue
        throw new Error('This chained output was already spent by this wallet.')
      }
      const cached = batchOutputs.get(point)
      // An optional payout can have a known value but untraceable inscriptions.
      if (
        walletCoins.has(point) ||
        (cached && (!required || cached.previous.inscriptions !== null))
      )
        continue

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
      if (!parent.untraceable) {
        const needsWalletCoin = owner && required
        // A co-signer can still supply their own funding proof for a partial parent.
        if (!needsWalletCoin && review.commitment !== 'whole') continue
        if (parent.published === undefined) {
          const { esplora } = await chainClients(network)
          parent.published = (await esplora.transaction(id).catch(rethrowAsChainRead)) !== null
        }
        if (parent.published) {
          if (!needsWalletCoin) continue
          throw new Error(
            'This published parent output is missing from the wallet’s available coins.',
          )
        }
        if ([...previousOutputs.values()].some((previous) => previous.unpublished)) {
          if (!needsWalletCoin) continue
          throw new Error('A chained parent spends an unverified unpublished input.')
        }
        const problem = psbtParentProblem(parent.tx, review, networks[network])
        if (problem) {
          if (!required) continue
          throw new Error(problem)
        }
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
      const traced = !parent.untraceable.has(vout)
      const walletInscriptions = review.walletInscriptionsByOutput?.get(vout)
      // Preserve wallet IDs for later warnings even if other inputs fill the parent's display list.
      const inscriptions =
        walletInscriptions && output.inscriptionCount > maximumInscriptionsPerCoin
          ? [...new Set([...walletInscriptions, ...output.inscriptions])].slice(
              0,
              maximumInscriptionsPerCoin,
            )
          : output.inscriptions
      const previous: PreviousOutput = {
        value: output.value,
        scriptPubKey: hex.encode(raw.script),
        inscriptions: traced ? inscriptions : null,
        inscriptionCount: traced ? output.inscriptionCount : 0,
        ...(traced && walletInscriptions && { walletInscriptions }),
      }
      const batch: BatchOutput = { parent, previous }
      batchOutputs.set(point, batch)
      if (!owner) continue

      if (!traced) {
        if (!required) continue
        throw new Error('Saffron cannot trace the inscriptions in this chained output.')
      }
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
        inscriptions,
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
