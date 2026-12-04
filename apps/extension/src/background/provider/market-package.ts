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
import { chainClients } from '../services/chain-clients'
import { requireUnlockedCoins } from '../services/coin-control'
import { readInscriptionNamer } from '../services/inscription-names'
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
} from './market-account'

type MarketView = Extract<ApprovalView, { kind: 'market-package' }>

export async function reviewForMarket(
  wallet: ConnectedWallet,
  origin: string,
  { request, rootOutpoints, buyerFunding }: PreparedMarketPackage,
) {
  const { record, network } = wallet
  const account = await marketAccount(wallet, origin)
  const sync = await siteSync(record, network, maximumSyncAgeMilliseconds)
  const state = await readSiteAccount(wallet, origin, account.ordinals.address)
  const pending = await pendingOutpoints({ walletId: record.id, network })
  const walletOutpoints = new Set(sync.utxos.map(outpointOf))
  if (buyerFunding.some((point) => !walletOutpoints.has(point))) {
    throw new Error('Purchase funding must belong to the connected wallet.')
  }

  const previousOutputs = await readPreviousOutputs(rootOutpoints, network, { marketRoots: true })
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

  const { ord } = await chainClients(network)
  const named = await readInscriptionNamer(
    review.assets.flatMap((asset) => asset.inscriptions),
    sync.snapshot,
    ord,
  )
  const signing = new Set(review.signingCoins.map(outpointOf))
  const wallets = await loadWalletState()
  const sibling = review.kind === 'purchase' ? await otherWalletsOf(wallets, record, network) : null

  function sellingWallet(outpoint: string) {
    const root = previousOutputs.get(outpoint)

    if (!sibling || !root) return null

    const owner = addressOfScript(hex.decode(root.scriptPubKey), networks[network])

    return owner ? sibling(owner) : null
  }

  const pastWindow = await localPayouts(wallets, network, review.outputs, 'past-restore-window')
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
    earlierListings: state.listings
      .filter((listing) => signing.has(listing.outpoint))
      .map(({ outpoint, value }) => ({ outpoint, value })),
    problem: null,
  }

  await readSiteAccount(wallet, origin, account.ordinals.address)

  return { review, view, wallet, ordinalsAddress: account.ordinals.address, walletOutpoints }
}

export async function signReviewedMarket(
  { wallet, review, ordinalsAddress, walletOutpoints }: Awaited<ReturnType<typeof reviewForMarket>>,
  origin: string,
) {
  const outpoints = review.signingCoins.map(outpointOf)
  const { record, network, lockedSince } = wallet
  const state = await readSiteAccount(wallet, origin, ordinalsAddress)

  requireUnlockedCoins(state, outpoints)

  if (await spentElsewhere({ walletId: record.id, network }, outpoints)) {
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

  const signedAt = Date.now()
  const listings =
    review.kind === 'listing'
      ? review.assets.map((asset, index) => {
          const payout = review.payouts.length === 1 ? review.payouts[0] : review.payouts[index]

          if (!payout) throw new Error('The listed coin has no matching payout.')

          return {
            outpoint: asset.outpoint,
            address: payout.address,
            value: payout.value.toString(),
            signedAt,
          }
        })
      : []

  await commitDestinations(
    wallet,
    origin,
    ordinalsAddress,
    review.paymentDestinations,
    listings,
    outpoints,
    walletOutpoints,
  )
  if (review.kind === 'purchase')
    await reserveLocalPayouts(network, review.outputs, lockedSince, 'market-payout')
  await readSiteAccount(wallet, origin, ordinalsAddress)
  invalidateSync()

  return signed
}
