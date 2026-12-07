import {
  addressOfScript,
  bareScriptOf,
  networks,
  outpointOf,
  type PreparedMarketPackage,
  reviewMarketPackage,
  signMarketPackage,
} from '@saffron/core'
import { hex } from '@scure/base'
import type { ApprovalView } from '../../shared/approval-types'
import { maximumSyncAgeMilliseconds } from '../../shared/sync-age'
import { ownAddressesForAccount } from '../services/address-discovery'
import { chainClients, withFundingReads } from '../services/chain-clients'
import { requireUnlockedCoins } from '../services/coin-control'
import { type InscriptionNamer, readInscriptionNamer } from '../services/inscription-names'
import { completeMarketListingSync, warmMarketListingSync } from '../services/listing-sync'
import { localPayouts, reserveLocalPayouts } from '../services/local-payouts'
import { pendingOutpoints, spentElsewhere } from '../services/pending-spends'
import { otherWalletsOf, readPreviousOutputs } from '../services/psbt-signing'
import { spentMeanwhileMessage } from '../services/send'
import { requireSameSession } from '../services/session'
import { coinKeys, wipeKeys } from '../services/signing-keys'
import { siteSync } from '../services/site-sync'
import { siteWindow } from '../services/site-window'
import { staleError } from '../services/stale-review'
import { invalidateSync } from '../services/sync'
import { loadWalletState } from '../state/state-store'
import { type ConnectedWallet, readSiteAccount } from './connections'
import {
  commitDestinations,
  marketAccount,
  marketReceiveWindow,
  requireFreshMarketDestinations,
  requireMarketSeed,
} from './market-account'

type MarketView = Extract<ApprovalView, { kind: 'market-package' }>

export async function reviewForMarket(
  wallet: ConnectedWallet,
  origin: string,
  { request, rootOutpoints, buyerFunding }: PreparedMarketPackage,
  knownNamer?: InscriptionNamer,
) {
  const { record, network } = wallet
  requireMarketSeed(record)
  await readSiteAccount(wallet, origin)

  const isListing = request.kind === 'listing'
  // Purchases verify buyer funding ownership before requesting roots from Esplora and ord.
  const [account, syncOrBase, listingPreviousOutputs] = await withFundingReads((trackRead) =>
    Promise.all([
      trackRead(() => marketAccount(wallet, origin)),
      trackRead(() =>
        isListing
          ? warmMarketListingSync(record, network, maximumSyncAgeMilliseconds)
          : siteSync(record, network, maximumSyncAgeMilliseconds),
      ),
      isListing
        ? readPreviousOutputs(rootOutpoints, network, { marketRoots: true }, trackRead)
        : null,
    ]),
  )
  const [state, pending] = await Promise.all([
    readSiteAccount(wallet, origin, account.ordinals.address),
    pendingOutpoints({ walletId: record.id, network }),
  ])
  if ('utxos' in syncOrBase && buyerFunding.length > 0) {
    const walletOutpoints = new Set(syncOrBase.utxos.map(outpointOf))
    if (buyerFunding.some((point) => !walletOutpoints.has(point))) {
      throw new Error('Purchase funding must belong to the connected wallet.')
    }
  }

  const previousOutputs =
    listingPreviousOutputs ??
    (await readPreviousOutputs(rootOutpoints, network, { marketRoots: true }))
  const sync =
    'utxos' in syncOrBase
      ? syncOrBase
      : await completeMarketListingSync(
          record,
          network,
          account.ordinals,
          syncOrBase,
          rootOutpoints,
          previousOutputs,
        )
  const fresh = marketReceiveWindow(state, account.addresses)
  const ownAddress = ownAddressesForAccount(account.addresses, state)
  const review = reviewMarketPackage(request, {
    network: networks[network],
    coins: sync.utxos.filter((coin) => !pending.has(outpointOf(coin))),
    previousOutputs,
    ownAddress,
    ordinalsAddress: account.ordinals.address,
    paymentAddresses: fresh,
    lockedOutpoints: new Set(state.lockedOutpoints),
    tipHeight: sync.tipHeight,
    tipMedianTime: sync.tipMedianTime,
  })

  requireFreshMarketDestinations(review.paymentDestinations, fresh)

  const assetInscriptionIds = review.assets.flatMap((asset) => asset.inscriptions)
  const reusableNamer =
    knownNamer !== undefined && assetInscriptionIds.every((id) => knownNamer(id).number !== null)
      ? knownNamer
      : null

  const [named, wallets] = await Promise.all([
    reusableNamer ??
      chainClients(network).then(({ ord }) =>
        readInscriptionNamer(assetInscriptionIds, sync.snapshot, ord),
      ),
    review.kind === 'purchase' ? loadWalletState() : Promise.resolve(null),
  ])
  const [sibling, pastWindow] = await Promise.all([
    review.kind === 'purchase' && wallets ? otherWalletsOf(wallets, record, network) : null,
    review.kind === 'purchase' && wallets
      ? localPayouts(wallets, network, review.outputs, 'past-restore-window')
      : [],
  ])

  function sellingWallet(outpoint: string) {
    const root = previousOutputs.get(outpoint)

    if (!sibling || !root) return null

    const owner = addressOfScript(hex.decode(root.scriptPubKey), networks[network])

    return owner ? sibling(owner) : null
  }

  const view: MarketView = {
    kind: 'market-package',
    operation: review.kind,
    warnings: review.warnings,
    origin,
    network,
    walletId: record.id,
    walletName: record.name,
    assets: review.assets.map((asset) => ({
      ...asset,
      sellingWallet: sellingWallet(asset.outpoint),
      value: asset.value.toString(),
      inscriptions: asset.inscriptions.map(named),
    })),
    payouts: review.payouts.map(({ address, value }) => ({ address, value: value.toString() })),
    outputs: review.outputs.map(({ address, script, value }, index) => {
      const own = address ? ownAddress(address) : null
      const recipient = own?.role === 'change' ? 'receive' : (own?.role ?? null)

      return {
        address,
        script: address ? null : bareScriptOf(hex.decode(script)),
        value: value.toString(),
        own: index === review.changeOutputIndex ? 'change' : recipient,
      }
    }),
    walletsPastRestoreWindow: pastWindow.map(({ id, name }) => ({ id, name })),
    fee: review.fee.toString(),
    feeRate: review.feeRate,
    leaving: review.leaving.toString(),
    problem: null,
  }

  await readSiteAccount(wallet, origin, account.ordinals.address)

  return {
    review,
    view,
    named,
    wallet,
    ordinalsAddress: account.ordinals.address,
    addresses: account.addresses,
  }
}

export async function signReviewedMarket(
  { wallet, review, ordinalsAddress, addresses }: Awaited<ReturnType<typeof reviewForMarket>>,
  origin: string,
) {
  const outpoints = review.signingCoins.map(outpointOf)
  const { record, network, lockedSince } = wallet
  const [state, spent] = await Promise.all([
    readSiteAccount(wallet, origin, ordinalsAddress),
    spentElsewhere({ walletId: record.id, network }, outpoints),
  ])

  requireUnlockedCoins(state, outpoints)

  if (spent) {
    throw staleError(spentMeanwhileMessage, siteWindow)
  }

  const keys = await coinKeys(record, review.signingCoins)
  let signed: string[]

  try {
    requireSameSession(lockedSince)
    signed = signMarketPackage(review, keys)
  } finally {
    wipeKeys(keys)
  }

  await commitDestinations(
    wallet,
    origin,
    ordinalsAddress,
    review.paymentDestinations,
    outpoints,
    addresses,
  )
  if (review.kind === 'purchase')
    await reserveLocalPayouts(network, review.outputs, lockedSince, 'market-payout')
  await readSiteAccount(wallet, origin, ordinalsAddress)
  invalidateSync()

  return signed
}
