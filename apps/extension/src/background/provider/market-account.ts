import type { TrackChainRead } from '@saffron/chain'
import {
  carriesInscriptions,
  gapLimit,
  lastIssuableIndex,
  minimumFeeRate,
  networks,
  outpointOf,
} from '@saffron/core'
import { ProviderError, providerErrorCodes } from '@saffron/provider'
import { browsingSyncMilliseconds, maximumSyncAgeMilliseconds } from '../../shared/sync-age'
import { recordPaidReceiveIndexes } from '../services/address-discovery'
import { chainClients } from '../services/chain-clients'
import { requireUnlockedCoins } from '../services/coin-control'
import { primaryOrdinalsAddress } from '../services/ordinals-addresses'
import { pendingOutpoints } from '../services/pending-spends'
import { requireSameSession } from '../services/session'
import { updateAddresses } from '../services/shown-address'
import { rethrowAsChainRead, siteSync } from '../services/site-sync'
import { siteWindow } from '../services/site-window'
import { spendableCoins } from '../services/spend-paths'
import { staleError } from '../services/stale-review'
import { type WalletAddresses, walletAddresses } from '../services/wallet-addresses'
import { receiveIssuanceAnchor, withReservedReceiveIndexes } from '../state/address-indexes'
import type { AccountState, WalletRecord } from '../state/wallet-state'
import { providerUtxoOf, publicKeyOf } from './account-handlers'
import {
  authorizedSiteAccount,
  type ConnectedWallet,
  checkedPrimary,
  readSiteAccount,
  requireShownAccount,
} from './connections'

export const marketSeedMessage = 'Market packages require a recovery-phrase wallet.'
export const staleQuoteMessage = 'A quoted payment address is no longer fresh.'

export function requireMarketSeed(record: WalletRecord) {
  if (record.kind !== 'mnemonic') {
    throw new ProviderError({ code: providerErrorCodes.unsupported, message: marketSeedMessage })
  }
}

export async function marketAccount(wallet: ConnectedWallet, origin: string) {
  requireMarketSeed(wallet.record)

  const ordinals = await checkedPrimary(wallet, origin)
  const addresses = await walletAddresses(wallet.record, networks[wallet.network])
  const payment = addresses.payment('receive', 0)

  await readSiteAccount(wallet, origin, ordinals.address)

  const external = {
    version: 1 as const,
    ordinals: { address: ordinals.address, publicKey: publicKeyOf(ordinals) },
    payment: { address: payment.address, publicKey: publicKeyOf(payment) },
  }

  return { external, ordinals, payment, addresses }
}

export async function marketFundingPage(
  wallet: ConnectedWallet,
  origin: string,
  { cursor, size }: { cursor: number; size: number },
) {
  requireMarketSeed(wallet.record)
  await readSiteAccount(wallet, origin)

  const [account, sync] = await Promise.all([
    marketAccount(wallet, origin),
    siteSync(wallet.record, wallet.network, browsingSyncMilliseconds),
  ])
  const candidates = (await spendableCoins(sync, minimumFeeRate, null))
    .filter(
      (coin) =>
        (coin.role === 'receive' || coin.role === 'change') &&
        coin.spend.kind === 'key' &&
        coin.spend.scriptType === 'p2wpkh' &&
        !carriesInscriptions(coin),
    )
    .sort((a, b) => a.txid.localeCompare(b.txid) || a.vout - b.vout)
  const page = candidates.slice(cursor, cursor + size)
  const { ord } = await chainClients(wallet.network)
  const eligible = new Set(
    await ord
      .marketFundingOutpoints(page.map(outpointOf), wallet.network)
      .catch(rethrowAsChainRead),
  )
  const pending = await pendingOutpoints(sync)
  const current = await readSiteAccount(wallet, origin, account.ordinals.address)
  const unavailable = new Set([...current.lockedOutpoints, ...pending])

  return {
    utxos: page
      .filter((coin) => eligible.has(outpointOf(coin)) && !unavailable.has(outpointOf(coin)))
      .map(providerUtxoOf),
    nextCursor: cursor + size < candidates.length ? cursor + size : null,
  }
}

export function requireFreshMarketDestinations(
  destinations: readonly string[],
  fresh: readonly string[],
) {
  if (destinations.some((address, index) => fresh[index] !== address)) {
    throw staleError(staleQuoteMessage, siteWindow)
  }
}

// A quote alone reserves nothing, and it reads the account as the last sync saved it: no site
// waits on the chain for one. Approving a package fixes the actual destinations in the same
// serialized write that checks they are still fresh, after a review against a chain read at most
// 15 seconds old.
export function marketReceiveWindow(
  state: AccountState,
  addresses: WalletAddresses,
  count: number,
  firstPayout?: string,
) {
  let first = Math.max(state.issuedReceiveIndex, receiveIssuanceAnchor(state)) + 1
  const used = new Set(state.usedReceiveIndexes)
  let index = first
  // A listing can spend the first addresses of a larger quote. Crossing a distant paid index
  // can move the start of that quote, even when the individual listing would fit before it.
  const largest = firstPayout === undefined ? count : gapLimit
  for (let size = count; size <= largest; size++) {
    for (; index < first + size && index <= lastIssuableIndex; index++) {
      if (used.has(index)) first = index + 1
    }
    if (first + size - 1 > lastIssuableIndex) break
    if (firstPayout !== undefined && addresses.payment('receive', first).address !== firstPayout)
      continue
    return {
      first,
      addresses: Array.from(
        { length: count },
        (_, position) => addresses.payment('receive', first + position).address,
      ),
    }
  }
  return { first, addresses: [] }
}

// A purchase is reviewed against a sync at most 15 seconds old. The quote of its change starts that
// sync, so it runs while the site builds the package and not after the window opens. The quote
// waits for none of it: a sync that fails here is not kept, and the review's own shows why. A
// listing's review reads only its own coins, so a quote of its payouts starts nothing.
function startReviewSync({ record, network }: ConnectedWallet): void {
  void siteSync(record, network, maximumSyncAgeMilliseconds).catch(() => undefined)
}

// A listing pays only quoted addresses no payment has reached, so its review asks Esplora which
// of them one reached since the last sync and records those used: the review refuses a package
// that pays one, and the next quote skips them.
export async function recordPaidQuotes(
  wallet: ConnectedWallet,
  state: AccountState,
  count: number,
  firstPayout?: string,
  trackRead?: TrackChainRead,
) {
  const [addresses, { esplora }] = await Promise.all([
    walletAddresses(wallet.record, networks[wallet.network]),
    chainClients(wallet.network, trackRead),
  ])
  const { first, addresses: quoted } = marketReceiveWindow(state, addresses, count, firstPayout)
  const paid = await esplora.usedAddresses(quoted).catch(rethrowAsChainRead)

  await recordPaidReceiveIndexes(
    wallet.record.id,
    wallet.network,
    quoted.flatMap((address, position) => (paid.has(address) ? [first + position] : [])),
  )
}

export async function previewDestinations(
  wallet: ConnectedWallet,
  origin: string,
  purpose: 'payout' | 'change',
  count: number,
) {
  requireMarketSeed(wallet.record)
  await readSiteAccount(wallet, origin)
  if (purpose === 'change') startReviewSync(wallet)

  const addresses = await walletAddresses(wallet.record, networks[wallet.network])
  const state = await readSiteAccount(wallet, origin)
  const { addresses: candidates } = marketReceiveWindow(state, addresses, count)

  if (count === candidates.length) return candidates
  if (purpose === 'change') return []

  throw new Error('Too few Bitcoin payout addresses remain for this request.')
}

export async function commitDestinations(
  wallet: ConnectedWallet,
  origin: string,
  shown: string,
  destinations: readonly string[],
  outpoints: string[],
  verifiedAddresses?: WalletAddresses,
  firstPayout?: string,
) {
  let addresses = verifiedAddresses

  if (!addresses) {
    const account = await marketAccount(wallet, origin)

    requireShownAccount(shown, account.ordinals.address)
    addresses = account.addresses
  }

  const resolvedAddresses = addresses

  await updateAddresses(wallet.record.id, wallet.network, (current, state) => {
    authorizedSiteAccount(wallet, state, origin)
    requireShownAccount(shown, primaryOrdinalsAddress(resolvedAddresses, current).address)
    requireUnlockedCoins(current, outpoints)
    const { first, addresses: fresh } = marketReceiveWindow(
      current,
      resolvedAddresses,
      destinations.length,
      firstPayout,
    )
    requireFreshMarketDestinations(destinations, fresh)
    return withReservedReceiveIndexes(
      current,
      destinations.map((_, index) => first + index),
    )
  })
  requireSameSession(wallet.lockedSince)
}
