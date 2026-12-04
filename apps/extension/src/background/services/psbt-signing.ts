import {
  ChainRequestError,
  mapWithConcurrency,
  readCoinAssets,
  requestConcurrency,
} from '@saffron/chain'
import {
  type ChainCoin,
  committedSiteOutputs,
  type InputSignature,
  networks,
  outpointOf,
  type PreviousOutput,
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
import { ownAddressesForAccount } from './address-discovery'
import { chainClients } from './chain-clients'
import { requireUnlockedCoins } from './coin-control'
import { type InscriptionNamer, readInscriptionNamer } from './inscription-names'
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
import { walletAddresses } from './wallet-addresses'

export type SitePsbtRequest = { psbt: Uint8Array; toSign: ToSignInput[] | null; finalize: boolean }

export type ReviewedPsbt = {
  request: SitePsbtRequest
  site: SitePsbt
  review: SitePsbtReview
  committedInputs: string[]
  sharesInput: boolean
  previousOutputs: ReadonlyMap<string, PreviousOutput>
  earlierListings: SignedListing[] // listings previously signed for the coins in this request
  named: InscriptionNamer // numbers from the read it was reviewed against, and from ord
}

function sameCoinMessage(peers: number[]): string {
  return `Conflicts with ${peers.length === 1 ? 'PSBT' : 'PSBTs'} ${peers.join(', ')}. Each shared coin can be spent only once.`
}

const maximumOtherTransactions = 100
const maximumSignedTransactions = 100

type SignedTransaction = SpendScope & { txid: string }

// Each PSBT is reviewed against the wallet's coins of a read at most 15 seconds old, as a send is,
// leaving out coins a broadcast spent meanwhile.
export async function reviewSitePsbts(
  record: WalletRecord,
  network: WalletNetwork,
  requests: readonly SitePsbtRequest[],
  forBroadcast = false,
  maximumAgeMilliseconds = maximumSyncAgeMilliseconds,
): Promise<ReviewedPsbt[]> {
  const sync = await siteSync(record, network, maximumAgeMilliseconds)

  const state = await loadWalletState()
  const accountState = accountStateFor(state, record.id, network)
  const pending = await pendingOutpoints({ walletId: record.id, network })
  const coins = sync.utxos.filter((coin) => !pending.has(outpointOf(coin)))
  const ownAddress = ownAddressesForAccount(sync.addresses, accountState)
  const context = {
    lockedOutpoints: new Set(accountState.lockedOutpoints),
    tipHeight: sync.tipHeight,
    tipMedianTime: sync.tipMedianTime,
  }
  const reviewed: Omit<ReviewedPsbt, 'named'>[] = []
  const spenders = new Map<string, number[]>()
  let otherWallets: OtherWallets | null = null

  for (const [position, request] of requests.entries()) {
    const site = await withFundingTransactions(
      readSitePsbt({ psbt: request.psbt, toSign: request.toSign, coins }),
      network,
      record.kind === 'ledger' ? withDevicePreviousTransactions : withLegacyPreviousTransactions,
    )
    const needsInputCoins = site.signsTaproot || record.kind === 'ledger'
    const readOutpoints = site.otherInputs
      .filter(
        ({ hasPreviousOutput }) =>
          site.requiresPreviousOutputs || (needsInputCoins && !hasPreviousOutput),
      )
      .map(({ outpoint }) => outpoint)
    const previousOutputs = await readPreviousOutputs(readOutpoints, network, {
      suppliedParents: site.suppliedParents,
    })
    const signing = new Set(site.signing.map(({ coin }) => outpointOf(coin)))
    const committedInputs = [...signing]
    if (site.requiresPreviousOutputs) {
      for (const { outpoint } of site.otherInputs) committedInputs.push(outpoint)
    }
    for (const outpoint of committedInputs) {
      const numbers = spenders.get(outpoint)
      if (numbers) numbers.push(position + 1)
      else spenders.set(outpoint, [position + 1])
    }

    if (site.requiresPreviousOutputs && site.otherInputs.length > 0) {
      otherWallets ??= await otherWalletsOf(state, record, network)
    }

    await checkCoinPreviousTransactions(
      site.signing.map(({ coin }) => coin),
      network,
    ).catch(rethrowAsChainRead)

    reviewed.push({
      request,
      site,
      committedInputs,
      sharesInput: false,
      review: reviewSitePsbt(site, {
        previousOutputs,
        context,
        network: networks[network],
        ownAddress,
        otherWalletName: otherWallets ?? noOtherWallet,
        forBroadcast,
      }),
      previousOutputs,
      earlierListings: accountState.listings.filter(({ outpoint }) => signing.has(outpoint)),
    })
  }

  for (const [position, item] of reviewed.entries()) {
    const peers = new Set(item.committedInputs.flatMap((point) => spenders.get(point) ?? []))
    peers.delete(position + 1)
    if (!peers.size) continue

    const message = sameCoinMessage([...peers].sort((a, b) => a - b))
    if (forBroadcast) throw new Error(`PSBT ${position + 1}: ${message}`)
    item.sharesInput = true
    item.review.ownNotices.push(message)
    item.review.requiresBroadcastApproval = true
  }

  // Optional inputs and the destinations traced from them use the names in the snapshot.
  const { ord } = await chainClients(network)
  const named = await readInscriptionNamer(
    reviewed.flatMap(({ review, previousOutputs }) => {
      const verified = review.inputs.filter(
        (input) => input.signs || previousOutputs.has(input.outpoint),
      )
      const incoming =
        verified.length === review.inputs.length && review.fee !== null
          ? review.outputs.filter((output) => output.own !== null)
          : []
      return [
        ...verified.flatMap((input) => (input.own ? (input.inscriptions ?? []) : [])),
        ...incoming.flatMap((output) => output.inscriptions),
      ]
    }),
    sync.snapshot,
    ord,
  )

  return reviewed.map((psbt) => ({ ...psbt, named }))
}

type OtherWallets = SitePsbtCheck['otherWalletName']

const noOtherWallet: OtherWallets = () => null

// The user's other wallets that could have listed a coin here, each by the addresses its syncs
// found: a miniscript wallet signs only the sends Saffron builds, and a Ledger's keys are for its
// own network.
export async function otherWalletsOf(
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
      ownAddress: ownAddressesForAccount(
        await walletAddresses(wallet, networks[network]),
        accountStateFor(state, wallet.id, network),
      ),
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

  const committedInputs = reviewed.flatMap((item) => item.committedInputs)
  requireUnlockedCoins(accountState, committedInputs)

  // A send from the popup or another window while this one was open may have spent them.
  if (await spentElsewhere({ walletId: record.id, network }, committedInputs)) {
    throw staleError(spentMeanwhileMessage, siteWindow)
  }

  const signed =
    record.kind === 'ledger'
      ? signedWithLedger(reviewed, ledgerPsbtSignatures(ledger, reviewed.length), network)
      : await signedWithKeys(record, reviewed, coins, network)

  await recordListings(record, network, reviewed)
  const outputs = reviewed.flatMap(({ site, review }) => committedSiteOutputs(site, review))
  await reserveLocalPayouts(
    network,
    outputs,
    lockedSince,
    reviewed.some(({ review }) => review.listings.length > 0) ? 'market-payout' : 'reserve',
  )
  await recordSignedTransactions(
    { walletId: record.id, network },
    signed.flatMap(({ completed }, index) =>
      completed && !reviewed[index]?.review.requiresBroadcastApproval ? [completed.txid] : [],
    ),
  )
  // The site can immediately complete and broadcast a payment even when it requested a partial sighash.
  if (reviewed.some(({ site }) => site.commitment !== 'listing')) invalidateSync()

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

// Drop the history for coins that left this wallet. Reading a wallet Saffron switched to as it
// signed would drop every listing from the original wallet.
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

function outpointsByTransaction(outpoints: readonly string[]) {
  const byTransaction = new Map<string, { outpoint: string; vout: number; position: number }[]>()

  for (const [position, outpoint] of outpoints.entries()) {
    const [txid = '', vout = ''] = outpoint.split(':')
    const input = { outpoint, vout: Number(vout), position }
    const group = byTransaction.get(txid)

    if (group) group.push(input)
    else byTransaction.set(txid, [input])
  }

  return byTransaction
}

// A parent Esplora hasn't seen leaves its input amounts unknown in the Broadcast window.
export async function readPreviousValues(
  outpoints: readonly string[],
  network: WalletNetwork,
): Promise<Map<string, bigint>> {
  const values = new Map<string, bigint>()
  if (outpoints.length === 0) return values

  const groups = [...outpointsByTransaction(outpoints)].slice(0, maximumOtherTransactions)
  const { esplora } = await chainClients(network)
  await mapWithConcurrency(groups, requestConcurrency, async ([txid, inputs]) => {
    const parent = await esplora.decodedTransaction(txid).catch((error: unknown) => {
      if (error instanceof ChainRequestError && error.status === 404) return null
      return rethrowAsChainRead(error)
    })
    if (!parent) return

    for (const { outpoint, vout } of inputs) {
      if (!Number.isInteger(vout) || vout < 0 || vout >= parent.outputsLength) continue
      const value = parent.getOutput(vout).amount
      if (value !== undefined) values.set(outpoint, value)
    }
  })
  return values
}

// The coin of every input Saffron doesn't sign, the wallet's own included, from its funding
// transaction, which must hash to its txid.
export async function readPreviousOutputs(
  outpoints: readonly string[],
  network: WalletNetwork,
  {
    marketRoots,
    suppliedParents,
  }: {
    marketRoots?: boolean
    suppliedParents?: SitePsbt['suppliedParents']
  } = {},
): Promise<Map<string, PreviousOutput>> {
  if (outpoints.length === 0) return new Map()

  const byTransaction = outpointsByTransaction(outpoints)
  if (!marketRoots && byTransaction.size > maximumOtherTransactions) {
    throw new Error(
      `This PSBT spends coins Saffron doesn't sign from more than ${maximumOtherTransactions} transactions.`,
    )
  }

  const { esplora, ord } = await chainClients(network)
  const groups = await mapWithConcurrency(
    [...byTransaction],
    requestConcurrency,
    async ([txid, inputs]) => {
      const transaction = await esplora.transaction(txid).catch(rethrowAsChainRead)
      const supplied = !transaction && !marketRoots ? suppliedParents?.get(txid) : undefined

      if (!transaction && !supplied) {
        throw new Error(
          `This PSBT spends a coin of ${txid}, which isn't on the network yet, so Saffron can't check it.`,
        )
      }

      return { txid, inputs, blockHeight: transaction?.blockHeight ?? null, supplied }
    },
  )

  if (marketRoots) {
    const spenders = await esplora.outputSpenders(outpoints).catch(rethrowAsChainRead)

    if (outpoints.some((outpoint) => spenders.get(outpoint) !== null)) {
      throw new Error('A market package root is already spent.')
    }
  }

  const coins: (ChainCoin & { outpoint: string; scriptPubKey: string; unpublished: boolean })[] = []
  await mapWithConcurrency(
    groups,
    requestConcurrency,
    async ({ txid, inputs, blockHeight, supplied }) => {
      const transaction = supplied
        ? null
        : await esplora.decodedTransaction(txid).catch(rethrowAsChainRead)

      for (const { outpoint, vout, position } of inputs) {
        const output =
          transaction && vout < transaction.outputsLength
            ? transaction.getOutput(vout)
            : supplied?.[vout]
        if (!output) throw new Error(`${outpoint} doesn't exist`)

        coins[position] = {
          txid,
          vout,
          outpoint,
          value: output.amount ?? 0n,
          scriptPubKey: hex.encode(output.script ?? new Uint8Array()),
          blockHeight,
          unpublished: supplied !== undefined,
        }
      }
    },
  )
  const assets = await readCoinAssets(ord, coins, marketRoots ? network : undefined).catch(
    rethrowAsChainRead,
  )

  return new Map(
    coins.map((coin, position) => [
      coin.outpoint,
      {
        value: coin.value,
        scriptPubKey: coin.scriptPubKey,
        inscriptions: assets[position]?.indexed ? (assets[position]?.inscriptions ?? []) : null,
        unpublished: coin.unpublished,
        ...(marketRoots && coin.blockHeight === null && { unconfirmed: true }),
        ...(assets[position]?.hasRunes !== undefined && { hasRunes: assets[position].hasRunes }),
      },
    ]),
  )
}
