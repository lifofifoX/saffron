import { type EsploraBlock, type TrackChainRead, unspentWalletCoins } from '@saffron/chain'
import {
  addressOfScript,
  type ChainTip,
  type CoinAddress,
  chainTipOf,
  coinConfirmations,
  networks,
  type OwnAddress,
  type WalletUtxo,
  walletCoin,
} from '@saffron/core'
import { hex } from '@scure/base'
import { sessionKeys } from '../../shared/storage-keys'
import type { WalletNetwork, WalletSnapshot } from '../../shared/wallet-types'
import { loadWalletState } from '../state/state-store'
import { accountStateFor, type WalletRecord } from '../state/wallet-state'
import { readStorage } from '../storage/extension-storage'
import { ownAddressesForAccount, recordPaidReceiveIndexes } from './address-discovery'
import { type ChainClients, chainClients, withFundingReads } from './chain-clients'
import type { ReadOutput } from './psbt-signing'
import { requireSameSession, watchForLock } from './session'
import { rethrowAsChainRead } from './site-sync'
import { otherWalletMessage } from './sync'
import { type WalletAddresses, walletAddresses } from './wallet-addresses'
import { requireActiveWallet } from './wallets'

// What a site's request is reviewed against: a sync, or the coins of a listing's inputs.
export type CoinsRead = ChainTip & {
  addresses: WalletAddresses
  utxos: WalletUtxo[]
  snapshot: WalletSnapshot | null // names inscriptions it has read before
}

type ListingAccount = {
  addresses: WalletAddresses
  ownAddress: (address: string) => OwnAddress | null
  coinAddress: (address: string) => CoinAddress | null
  clients: ChainClients
}

// A listing commits only to its own coin and the payment at its index, so its review reads the
// coins its inputs spend, not the wallet. A coin is the wallet's when nothing spends it and its
// address is one the account knows. The session snapshot is read beside the chain calls so a
// large snapshot never delays starting Esplora requests.
async function listingAccount(
  record: WalletRecord,
  network: WalletNetwork,
  trackRead?: TrackChainRead,
): Promise<ListingAccount> {
  const [state, addresses, clients] = await Promise.all([
    loadWalletState(),
    walletAddresses(record, networks[network]),
    chainClients(network, trackRead),
  ])
  const ownAddress = ownAddressesForAccount(addresses, accountStateFor(state, record.id, network))

  return {
    addresses,
    ownAddress,
    clients,
    coinAddress(address) {
      const own = ownAddress(address)

      if (!own) return null

      return own.role === 'ordinals'
        ? addresses.ordinals(own.index)
        : addresses.payment(own.role, own.index)
    },
  }
}

function readListingSnapshot(
  record: WalletRecord,
  network: WalletNetwork,
): Promise<WalletSnapshot | null> {
  return readStorage<WalletSnapshot>('session', sessionKeys.snapshot(record.id, network))
}

// A read that fails failed on the chain, unless Saffron locked meanwhile.
function chainReadFailure(lockedSince: () => boolean) {
  return (error: unknown): never => {
    requireSameSession(lockedSince)

    return rethrowAsChainRead(error)
  }
}

async function requireListingWallet(record: WalletRecord, lockedSince: () => boolean) {
  requireSameSession(lockedSince)
  if ((await requireActiveWallet()).id !== record.id) throw new Error(otherWalletMessage)
}

// Each input's spender, funding transaction and assets, beside the tip. A read that fails stops
// the rest from starting and waits for the ones under way, as a review's funding reads do. A coin
// at a receive address no sync found paid marks it used, so Receive shows the next one.
export async function readListingCoins(
  record: WalletRecord,
  network: WalletNetwork,
  outpoints: readonly string[],
): Promise<CoinsRead> {
  const lockedSince = watchForLock()
  const { addresses, ownAddress, block, utxos, snapshot } = await withFundingReads(
    async (trackRead) => {
      const snapshotPromise = readListingSnapshot(record, network)
      const chainWork = (async () => {
        const account = await listingAccount(record, network, trackRead)
        const { clients, coinAddress } = account
        const tip = clients.esplora.tip(network)
        const [block, utxos] = await Promise.all([
          tip,
          unspentWalletCoins(clients, outpoints, {
            coinAddress,
            tipHeight: tip.then(({ height }) => height),
            readsLockStarts: false, // only a miniscript coin's timelocks need them, and it lists nothing
            network: clients.network,
          }),
        ]).catch(chainReadFailure(lockedSince))

        return { ...account, block, utxos }
      })()

      const [snapshot, read] = await Promise.all([snapshotPromise, chainWork])
      return { ...read, snapshot }
    },
  )

  await requireListingWallet(record, lockedSince)
  await recordPaidReceiveIndexes(
    record.id,
    network,
    utxos.flatMap((coin) => {
      const own = ownAddress(coin.address)

      return own?.role === 'receive' && !own.used ? [own.index] : []
    }),
  )

  return { ...chainTipOf(block), addresses, utxos, snapshot }
}

// A market listing spends only its roots, which its review reads whole (readPreviousOutputs), so
// its coins are the roots at the account's addresses, counted against the tip read beside them.
export async function readMarketListingCoins(
  record: WalletRecord,
  network: WalletNetwork,
  roots: Promise<ReadonlyMap<string, ReadOutput>>,
  trackRead?: TrackChainRead,
): Promise<CoinsRead> {
  const lockedSince = watchForLock()
  const snapshotPromise = readListingSnapshot(record, network)
  snapshotPromise.catch(() => undefined)
  const { addresses, coinAddress, clients } = await listingAccount(record, network, trackRead)
  const [block, read, snapshot] = await Promise.all([
    clients.esplora.tip(network).catch(chainReadFailure(lockedSince)),
    roots,
    snapshotPromise,
  ])

  await requireListingWallet(record, lockedSince)

  return {
    ...chainTipOf(block),
    addresses,
    utxos: rootCoins(read, coinAddress, block, clients.network),
    snapshot,
  }
}

function rootCoins(
  roots: ReadonlyMap<string, ReadOutput>,
  coinAddress: ListingAccount['coinAddress'],
  tip: EsploraBlock,
  network: ChainClients['network'],
): WalletUtxo[] {
  return [...roots].flatMap(([outpoint, root]) => {
    const [txid = '', vout = ''] = outpoint.split(':')
    const address = addressOfScript(hex.decode(root.scriptPubKey), network)
    const own = address ? coinAddress(address) : null

    if (!own || root.unpublished) return []

    const coin = { txid, vout: Number(vout), value: root.value, blockHeight: root.blockHeight }

    return [
      walletCoin(
        coin,
        own,
        { indexed: root.inscriptions !== null, inscriptions: root.inscriptions ?? [] },
        {
          confirmations: coinConfirmations(coin, tip.height, root.coinbase === true),
          lockStartTime: null,
        },
        network,
      ),
    ]
  })
}
