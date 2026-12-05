import { base64, hex } from '@scure/base'
import type { Transaction } from '@scure/btc-signer'
import { taprootTweakPrivKey } from '@scure/btc-signer/utils.js'
import { isCount } from '../numbers'
import { outpointOf } from '../utxos/types'
import {
  type MarketPackage,
  type MarketPackageContext,
  type MarketPackageReview,
  type MarketSigner,
  marketEntry,
  marketOutpoint,
  marketRoot,
  requireMarket,
} from './market-check'
import { checkMarketListing } from './market-listing'
import { checkMarketPurchase, purchaseLayout } from './market-purchase'
import { readPsbt, signedPsbtBytes } from './site-psbt'
import { readRawTransaction } from './transaction-id'

export type { MarketPackage, MarketPackageContext, MarketPackageReview } from './market-check'

type Reviewed = { transaction: Transaction; signers: MarketSigner[] }
type ParsedPackage = ReturnType<typeof readPackage>
type CachedPackage = {
  kind: MarketPackage['kind']
  expectedSpendSats: number | undefined
  psbts: string[]
  parents: string[]
  graph: ParsedPackage
  rootOutpoints: string[]
}
const authorizations = new WeakMap<MarketPackageReview, Reviewed[]>()
const preparedPackages = new WeakMap<MarketPackage, CachedPackage>()

function sameStrings(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((value, index) => value === second[index])
}

function cloneGraph(graph: ParsedPackage): ParsedPackage {
  return {
    ...graph,
    transfers: graph.transfers.map((transfer) => transfer.clone()),
    settlement: graph.settlement.clone(),
    recovery: graph.recovery ? graph.recovery.clone() : null,
  }
}

const maximumMarketEntries = 20
const maximumMarketInputs = 2500
const maximumDocumentLength = 1_000_000
const maximumPackageLength = 4_000_000

function checkRequest(value: Record<string, unknown>): asserts value is MarketPackage {
  const { version, kind, psbts, parents, expectedSpendSats } = value
  requireMarket(
    version === 1 &&
      (kind === 'listing' || kind === 'purchase') &&
      Array.isArray(psbts) &&
      Array.isArray(parents),
    'Pass a version 1 listing or purchase package.',
  )

  if (kind === 'listing') {
    requireMarket(expectedSpendSats === undefined, 'Only purchases have an expected wallet spend.')
  } else {
    requireMarket(
      isCount(expectedSpendSats) && expectedSpendSats > 0,
      'A purchase needs the exact positive expected spend in SATS.',
    )
  }
  requireMarket(
    kind === 'listing'
      ? psbts.length >= 3 && psbts.length <= maximumMarketEntries + 2 && parents.length === 0
      : psbts.length === 1 && parents.length >= 1 && parents.length <= maximumMarketEntries,
    'Unexpected number of market transactions',
  )

  const documents = [...psbts, ...parents]
  requireMarket(
    documents.every(
      (text) => typeof text === 'string' && text.length > 0 && text.length <= maximumDocumentLength,
    ) && documents.reduce((sum, text) => sum + text.length, 0) <= maximumPackageLength,
    'Market package is too large',
  )
}

function readPackage(request: Record<string, unknown>) {
  checkRequest(request)
  const { kind, psbts, parents } = request
  const listing = kind === 'listing'
  const transactions = psbts.map((psbt) => readPsbt(base64.decode(psbt)))
  const transfers = listing
    ? transactions.slice(0, -2)
    : parents.map((raw) => {
        const parent = readRawTransaction(raw)

        requireMarket(
          hex.encode(parent.unsignedTx) === raw.toLowerCase(),
          'A purchase parent must contain only its unsigned transaction',
        )

        return parent
      })
  const settlement = marketEntry(transactions, listing ? -2 : -1)
  const recovery = listing ? marketEntry(transactions, -1) : null
  let members = 0

  for (const transfer of transfers) {
    const count = transfer.outputsLength - 1

    requireMarket(
      count >= 1 && transfer.inputsLength === count * 2,
      'Invalid listing transfer layout',
    )
    members += count
  }

  requireMarket(
    members <= maximumMarketEntries && (members === transfers.length || transfers.length === 1),
    'Invalid listing or lot size',
  )
  requireMarket(
    new Set(transfers.map((transfer) => transfer.id)).size === transfers.length,
    'Repeated listing transfer',
  )

  const purchase = listing ? null : purchaseLayout(settlement, members, transfers.length)

  for (const transaction of new Set([...transactions, ...transfers])) {
    requireMarket(transaction.inputsLength <= maximumMarketInputs, 'Too many market inputs')
  }

  return { request, transfers, settlement, recovery, purchase }
}

function rootsOf({ transfers, settlement, purchase }: ReturnType<typeof readPackage>) {
  const rootOutpoints = transfers.flatMap((transfer) =>
    Array.from({ length: transfer.inputsLength }, (_, index) => marketOutpoint(transfer, index)),
  )
  const buyerFunding: string[] = []

  if (purchase) {
    const { anchor, firstFunding } = purchase
    rootOutpoints.push(marketOutpoint(settlement, anchor))
    for (let index = firstFunding; index < settlement.inputsLength; index += 1)
      buyerFunding.push(marketOutpoint(settlement, index))
    rootOutpoints.push(...buyerFunding)
  }

  requireMarket(
    rootOutpoints.length === new Set(rootOutpoints).size,
    'Market package spends a root coin twice',
  )

  return { rootOutpoints, buyerFunding }
}

export function prepareMarketPackage(value: Record<string, unknown>) {
  const graph = readPackage(value)
  const roots = rootsOf(graph)

  preparedPackages.set(graph.request, {
    kind: graph.request.kind,
    expectedSpendSats: graph.request.expectedSpendSats,
    psbts: [...graph.request.psbts],
    parents: [...graph.request.parents],
    graph,
    rootOutpoints: roots.rootOutpoints,
  })

  return { request: graph.request, ...roots }
}

export type PreparedMarketPackage = ReturnType<typeof prepareMarketPackage>

export function reviewMarketPackage(
  request: MarketPackage,
  context: MarketPackageContext,
): MarketPackageReview {
  const cached = preparedPackages.get(request)
  const matches =
    cached !== undefined &&
    request.version === 1 &&
    request.kind === cached.kind &&
    request.expectedSpendSats === cached.expectedSpendSats &&
    Array.isArray(request.psbts) &&
    Array.isArray(request.parents) &&
    sameStrings(request.psbts, cached.psbts) &&
    sameStrings(request.parents, cached.parents)
  const graph = matches ? cloneGraph(cached.graph) : readPackage(request)
  const rootOutpoints = matches ? cached.rootOutpoints : rootsOf(graph).rootOutpoints

  const { review, signing } = graph.recovery
    ? checkMarketListing(graph.transfers, graph.settlement, graph.recovery, context)
    : checkMarketPurchase(graph.transfers, graph.settlement, context, request.expectedSpendSats)

  let unknownRunes = false
  for (const point of rootOutpoints) {
    const root = marketRoot(context, point)
    if (root.unconfirmed) {
      review.warnings.push(
        `Input ${point} is unconfirmed. Its inscriptions and runes are unknown and could be transferred or burned.`,
      )
    } else if (root.hasRunes) {
      review.warnings.push(
        `Input ${point} carries runes. This package could transfer them to another address or burn them.`,
      )
    } else if (root.hasRunes === undefined) {
      unknownRunes = true
    }
  }
  if (unknownRunes) {
    review.warnings.push(
      'Some rune balances are unknown. This package could transfer or burn runes.',
    )
  }

  if (
    review.signingCoins.some(
      (coin) =>
        coin.confirmations === 0 && !context.previousOutputs.get(outpointOf(coin))?.unconfirmed,
    )
  ) {
    review.warnings.push(
      'A confirmed input is still pending in this wallet. Broadcasting may need to wait for coinbase maturity.',
    )
  }
  authorizations.set(review, signing)

  return review
}

export function signMarketPackage(
  review: MarketPackageReview,
  privateKeys: ReadonlyMap<string, Uint8Array>,
): string[] {
  const signing = authorizations.get(review)

  requireMarket(signing, 'Review the market package before signing')

  const tweakedKeys = new Map<string, Uint8Array>()

  try {
    return signing.map(({ transaction, signers }) => {
      const signed = transaction.clone()

      for (const { index, coin, path, sighash } of signers) {
        requireMarket(coin.spend.kind === 'key', 'Missing market signing key')

        const secret = privateKeys.get(coin.spend.publicKey)

        requireMarket(secret, 'Missing market signing key')

        if (path === 'ordinary') {
          signed.signIdx(secret, index, [sighash])
          continue
        }

        // Sale signs with the BIP86 output key Q. For recovery btc-signer additionally
        // tweaks Q by the one-leaf root, after normalizing both x-only parities.
        let tweaked = tweakedKeys.get(coin.spend.publicKey)

        if (!tweaked) {
          tweaked = taprootTweakPrivKey(secret)
          tweakedKeys.set(coin.spend.publicKey, tweaked)
        }

        signed.signIdx(tweaked, index, [sighash])
      }

      return base64.encode(
        signedPsbtBytes(
          signed,
          signers.map(({ sighash }) => sighash),
        ),
      )
    })
  } finally {
    for (const tweaked of tweakedKeys.values()) tweaked.fill(0)
  }
}
