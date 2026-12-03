import {
  mapWithConcurrency,
  readCoinAssets,
  requestConcurrency,
  transactionHexes,
} from '@saffron/chain'
import {
  type InputSignature,
  networks,
  outpointOf,
  type PreviousOutput,
  readRawTransaction,
  readSitePsbt,
  reviewSitePsbt,
  type SignedSitePsbt,
  type SitePsbt,
  type SitePsbtCheck,
  type SitePsbtReview,
  signSitePsbt,
  signSitePsbtWithSignatures,
  type ToSignInput,
  type WalletUtxo,
} from '@saffron/core'
import { hex } from '@scure/base'
import type { LedgerSignatures } from '../../shared/approval-types'
import { sessionKeys } from '../../shared/storage-keys'
import { maximumSyncAgeMilliseconds } from '../../shared/sync-age'
import type { WalletNetwork } from '../../shared/wallet-types'
import { loadWalletState, updateAccountState } from '../state/state-store'
import {
  accountStateFor,
  type SignedListing,
  type WalletRecord,
  type WalletState,
} from '../state/wallet-state'
import { readStorage, updateSession } from '../storage/extension-storage'
import { storedUsedIndexes } from './address-discovery'
import { chainClients } from './chain-clients'
import { requireUnlockedCoins } from './coin-control'
import {
  type InscriptionNamer,
  readInscriptionNamer,
  UnnamedInscriptionsError,
} from './inscription-names'
import { ledgerPsbtSignatures } from './ledger-signing'
import { reserveLocalPayouts } from './local-payouts'
import { pendingOutpoints, type SpendScope, spentElsewhere } from './pending-spends'
import {
  checkCoinPreviousTransactions,
  withDevicePreviousTransactions,
  withLegacyPreviousTransactions,
} from './previous-transactions'
import { spentMeanwhileMessage } from './send'
import { watchForLock } from './session'
import { coinKeys, wipeKeys } from './signing-keys'
import { rethrowAsChainRead, siteSync } from './site-sync'
import { siteWindow } from './site-window'
import { staleError } from './stale-review'
import { invalidateSync } from './sync'
import { ownAddressesOf, walletAddresses } from './wallet-addresses'

export type SitePsbtRequest = { psbt: Uint8Array; toSign: ToSignInput[] | null; finalize: boolean }

export type ReviewedPsbt = {
  request: SitePsbtRequest
  site: SitePsbt
  review: SitePsbtReview
  previousOutputs: ReadonlyMap<string, PreviousOutput>
  earlierListings: SignedListing[] // of the coins it signs, which still hold
  named: InscriptionNamer // numbers from the read it was reviewed against, and from ord
}

export const sameCoinMessage = 'Two PSBTs in this request sign the same coin'

const maximumOtherTransactions = 100
const maximumSignedTransactions = 100

type SignedTransaction = SpendScope & { txid: string }

// Each PSBT is reviewed against the wallet's coins of a read at most 15 seconds old, as a send is,
// leaving out coins a broadcast spent meanwhile.
export async function reviewSitePsbts(
  record: WalletRecord,
  network: WalletNetwork,
  requests: readonly SitePsbtRequest[],
): Promise<ReviewedPsbt[]> {
  const sync = await siteSync(record, network, maximumSyncAgeMilliseconds)

  const state = await loadWalletState()
  const accountState = accountStateFor(state, record.id, network)
  const pending = await pendingOutpoints({ walletId: record.id, network })
  const coins = sync.utxos.filter((coin) => !pending.has(outpointOf(coin)))
  const ownAddress = ownAddressesOf(sync)
  const context = {
    lockedOutpoints: new Set(accountState.lockedOutpoints),
    tipHeight: sync.tipHeight,
    tipMedianTime: sync.tipMedianTime,
  }
  const reviewed: Omit<ReviewedPsbt, 'named'>[] = []
  const signed = new Set<string>() // the coins the PSBTs before this one sign
  let otherWallets: OtherWallets | null = null

  for (const request of requests) {
    const site = await withFundingTransactions(
      readSitePsbt({ psbt: request.psbt, toSign: request.toSign, coins }),
      network,
      record.kind === 'ledger' ? withDevicePreviousTransactions : withLegacyPreviousTransactions,
    )
    const previousOutputs =
      site.commitment === 'whole' ? await readPreviousOutputs(site, network) : new Map()
    const signing = new Set(site.signing.map(({ coin }) => outpointOf(coin)))

    // Each PSBT is reviewed alone, so a second listing of a coin would show no warning of the first.
    if ([...signing].some((outpoint) => signed.has(outpoint))) throw new Error(sameCoinMessage)

    for (const outpoint of signing) signed.add(outpoint)

    // Only a whole signature beside inputs Saffron doesn't sign asks whose those are.
    if (site.commitment === 'whole' && site.otherInputs.length > 0) {
      otherWallets ??= await otherWalletsOf(state, record, network)
    }

    await checkCoinPreviousTransactions(
      site.signing.map(({ coin }) => coin),
      network,
    ).catch(rethrowAsChainRead)

    reviewed.push({
      request,
      site,
      review: reviewSitePsbt(site, {
        previousOutputs,
        context,
        network: networks[network],
        ownAddress,
        otherWalletName: otherWallets ?? noOtherWallet,
      }),
      previousOutputs,
      earlierListings: accountState.listings.filter(({ outpoint }) => signing.has(outpoint)),
    })
  }

  // What the wallet takes in, what it lists and what its own coins carry are named by number:
  // its read may not have numbered every one yet. Another's landing with someone else needs none.
  const { ord } = await chainClients(network)
  const named = await readInscriptionNamer(
    reviewed.flatMap(({ review, site }) => [
      ...review.outputs.flatMap((output) => (output.own === null ? [] : output.inscriptions)),
      ...review.listings.flatMap((listing) => listing.inscriptions),
      ...site.signing.flatMap(({ coin }) => coin.inscriptions),
    ]),
    sync.snapshot,
    ord,
  ).catch((error: unknown) => {
    if (error instanceof UnnamedInscriptionsError) throw error

    return rethrowAsChainRead(error)
  })

  return reviewed.map((psbt) => ({ ...psbt, named }))
}

type OtherWallets = SitePsbtCheck['otherWalletName']

const noOtherWallet: OtherWallets = () => null

// The user's other wallets that could have listed a coin here, each by the addresses its syncs
// found: a miniscript wallet signs only the sends Saffron builds, and a Ledger's keys are for its
// own network.
async function otherWalletsOf(
  state: WalletState,
  active: WalletRecord,
  network: WalletNetwork,
): Promise<OtherWallets> {
  const others = state.wallets.filter(
    (wallet) =>
      wallet.id !== active.id &&
      wallet.kind !== 'miniscript' &&
      (wallet.kind !== 'ledger' || wallet.network === network),
  )
  const lookups = await Promise.all(
    others.map(async (wallet) => ({
      name: wallet.name,
      ownAddress: ownAddressesOf({
        addresses: await walletAddresses(wallet, networks[network]),
        used: storedUsedIndexes(accountStateFor(state, wallet.id, network)),
      }),
    })),
  )

  return (address) => lookups.find(({ ownAddress }) => ownAddress(address))?.name ?? null
}

// Signs what the window showed, once the coins' locks still allow it, and records each listing
// and each whole transaction it completed.
export async function signReviewedPsbts(
  record: WalletRecord,
  network: WalletNetwork,
  reviewed: readonly ReviewedPsbt[],
  ledger: LedgerSignatures | null = null,
  lockedSince = watchForLock(),
): Promise<SignedSitePsbt[]> {
  const accountState = accountStateFor(await loadWalletState(), record.id, network)
  const coins = reviewed.flatMap(({ site }) => site.signing.map(({ coin }) => coin))

  requireUnlockedCoins(accountState, coins.map(outpointOf))

  // A send from the popup or another window while this one was open may have spent them.
  if (await spentElsewhere({ walletId: record.id, network }, coins.map(outpointOf))) {
    throw staleError(spentMeanwhileMessage, siteWindow)
  }

  const signed =
    record.kind === 'ledger'
      ? signedWithLedger(reviewed, ledgerPsbtSignatures(ledger, reviewed.length), network)
      : await signedWithKeys(record, reviewed, coins, network)

  await recordListings(record, network, reviewed)
  // A whole signature fixes every output. A buyer can change all but the listing's payout.
  const outputs = reviewed.flatMap<{ address: string | null }>(({ review }) =>
    review.commitment === 'whole' ? review.outputs : review.listings.map(({ payment }) => payment),
  )
  await reserveLocalPayouts(network, outputs, lockedSince)
  await recordSignedTransactions(
    { walletId: record.id, network },
    signed.flatMap(({ completed }) => (completed ? [completed.txid] : [])),
  )
  // The site may broadcast a whole transaction it signed at once, from anywhere, so the next send
  // reads afresh. A listing goes out only once someone buys it.
  if (reviewed.some(({ site }) => site.commitment === 'whole')) invalidateSync()

  return signed
}

async function signedWithKeys(
  record: WalletRecord,
  reviewed: readonly ReviewedPsbt[],
  coins: WalletUtxo[],
  network: WalletNetwork,
): Promise<SignedSitePsbt[]> {
  const privateKeys = await coinKeys(record, coins)

  try {
    return reviewed.map(({ site, previousOutputs, request }) =>
      signSitePsbt(site, previousOutputs, privateKeys, request.finalize, networks[network]),
    )
  } finally {
    wipeKeys(privateKeys)
  }
}

function signedWithLedger(
  reviewed: readonly ReviewedPsbt[],
  signatures: InputSignature[][],
  network: WalletNetwork,
): SignedSitePsbt[] {
  return reviewed.map(({ site, previousOutputs, request }, position) =>
    signSitePsbtWithSignatures(
      site,
      previousOutputs,
      signatures[position] ?? [],
      request.finalize,
      networks[network],
    ),
  )
}

// Whether this wallet and network have a completed transaction on the list: without one, a push
// is none of them whatever it holds, so nothing reads it to tell.
export async function hasSignedForSite(scope: SpendScope): Promise<boolean> {
  const recorded =
    (await readStorage<SignedTransaction[]>('session', sessionKeys.siteTransactions)) ?? []

  return recorded.some(
    (entry) => entry.walletId === scope.walletId && entry.network === scope.network,
  )
}

// Takes a transaction Saffron completed for a site in this session, for this wallet and network,
// off the list: it goes out without asking once, and pushed again it asks.
export async function takeSignedForSite(scope: SpendScope, txid: string): Promise<boolean> {
  let found = false

  await updateSession<readonly SignedTransaction[] | null>(
    sessionKeys.siteTransactions,
    (current) => {
      if (!current) return current

      const remaining = current.filter(
        (entry) =>
          entry.txid !== txid ||
          entry.walletId !== scope.walletId ||
          entry.network !== scope.network,
      )

      found = remaining.length < current.length

      return found ? remaining : current
    },
  )

  return found
}

async function recordSignedTransactions(scope: SpendScope, txids: string[]): Promise<void> {
  if (txids.length === 0) return

  await updateSession<SignedTransaction[]>(sessionKeys.siteTransactions, (current) =>
    [...(current ?? []), ...txids.map((txid) => ({ ...scope, txid }))].slice(
      -maximumSignedTransactions,
    ),
  )
}

// A listing holds until its coin moves, so one whose coin left the wallet's read is dropped. The
// read is this wallet's own: that of a wallet Saffron switched to as it signed holds none of its
// coins, and would drop every listing.
async function recordListings(
  record: WalletRecord,
  network: WalletNetwork,
  reviewed: readonly ReviewedPsbt[],
): Promise<void> {
  const listed = reviewed.flatMap(({ review }) =>
    review.listings.map(
      (listing): SignedListing => ({
        outpoint: listing.outpoint,
        address: listing.payment.address,
        value: listing.payment.value.toString(),
        signedAt: Date.now(),
      }),
    ),
  )

  if (listed.length === 0) return

  const sync = await siteSync(record, network, maximumSyncAgeMilliseconds)
  const unspent = new Set(sync.utxos.map(outpointOf))

  await updateAccountState(record.id, network, (current) => ({
    ...current,
    listings: [...current.listings, ...listed].filter(({ outpoint }) => unspent.has(outpoint)),
  }))
}

// A Legacy coin goes into a PSBT only with its funding transaction, which the sync doesn't keep.
// A Legacy coin can't be written without its funding transaction; a Ledger checks SegWit v0
// amounts with theirs.
async function withFundingTransactions(
  site: SitePsbt,
  network: WalletNetwork,
  attach: typeof withLegacyPreviousTransactions,
): Promise<SitePsbt> {
  const coins = await attach(
    site.signing.map(({ coin }) => coin),
    network,
  ).catch(rethrowAsChainRead)

  return {
    ...site,
    signing: site.signing.map((entry, position) => ({
      ...entry,
      coin: coins[position] as WalletUtxo,
    })),
  }
}

// The coin of every input Saffron doesn't sign, the wallet's own included, from its funding
// transaction, which must hash to its txid.
async function readPreviousOutputs(
  site: SitePsbt,
  network: WalletNetwork,
): Promise<Map<string, PreviousOutput>> {
  const inputs = site.otherInputs.map(({ outpoint }) => {
    const [txid = '', vout = ''] = outpoint.split(':')

    return { outpoint, txid, vout: Number(vout) }
  })
  const txids = [...new Set(inputs.map(({ txid }) => txid))]

  if (txids.length > maximumOtherTransactions) {
    throw new Error(
      `This PSBT spends coins Saffron doesn't sign from more than ${maximumOtherTransactions} transactions.`,
    )
  }

  if (txids.length === 0) return new Map()

  const { esplora, ord } = await chainClients(network)
  const transactions = await mapWithConcurrency(txids, requestConcurrency, (txid) =>
    esplora.transaction(txid),
  ).catch(rethrowAsChainRead)
  // One the site means to broadcast with this PSBT can't be checked, and asking again won't help.
  const unknown = txids.find((_, position) => !transactions[position])

  if (unknown) {
    throw new Error(
      `This PSBT spends a coin of ${unknown}, which isn't on the network yet, so Saffron can't check it.`,
    )
  }

  const hexes = await transactionHexes(esplora, txids).catch(rethrowAsChainRead)
  const heights = new Map(
    txids.map((txid, position) => [txid, transactions[position]?.blockHeight ?? null]),
  )
  const coins = inputs.map((input) => {
    const transaction = readRawTransaction(hexes.get(input.txid) ?? '')

    if (input.vout >= transaction.outputsLength) throw new Error(`${input.outpoint} doesn't exist`)

    const output = transaction.getOutput(input.vout)

    return {
      ...input,
      value: output.amount ?? 0n,
      scriptPubKey: hex.encode(output.script ?? new Uint8Array()),
      blockHeight: heights.get(input.txid) ?? null,
    }
  })
  const assets = await readCoinAssets(ord, coins).catch(rethrowAsChainRead)

  return new Map(
    coins.map((coin, position) => [
      coin.outpoint,
      {
        value: coin.value,
        scriptPubKey: coin.scriptPubKey,
        inscriptions: assets[position]?.indexed ? (assets[position]?.inscriptions ?? []) : null,
      },
    ]),
  )
}
