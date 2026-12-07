import { createOrdClient, defaultEndpoints } from '@saffron/chain'
import {
  carriesInscriptions,
  minimumFeeRate,
  receiveWindowFullMessage,
  type WalletUtxo,
} from '@saffron/core'
import {
  type Balance,
  type BalanceV2,
  type CommonRequests,
  type InscriptionPage,
  type ProviderAddress,
  ProviderError,
  type ProviderUtxo,
  providerErrorCodes,
} from '@saffron/provider'
import { browser } from 'wxt/browser'
import { browsingSyncMilliseconds } from '../../shared/sync-age'
import { primaryOrdinalsAddress } from '../services/ordinals-addresses'
import { siteReceiveAddresses } from '../services/receive'
import { LockedError, requireSameSession, watchForLock } from '../services/session'
import { spendableCoins } from '../services/spend-paths'
import { otherWalletMessage, recentSyncResult, type SyncResult } from '../services/sync'
import type { WalletAddress } from '../services/wallet-addresses'
import { requestApproval } from './approvals'
import {
  activeSite,
  authorizedSiteAccount,
  type ConnectedWallet,
  checkedPrimary,
  connectedRecord,
  connectSite,
  disconnectEverywhere,
  isUnlocked,
  lockedError,
  readSiteAccount,
  requireActiveSite,
  requireShownAccount,
  scriptWalletError,
  switchedError,
} from './connections'
import { type ProviderHandler, pageOf } from './provider-params'
import { announceDisconnect } from './site-events'
import { chainFailure, failureOf } from './site-failures'
import { connectView } from './site-views'

type AccountMethod = Extract<
  keyof CommonRequests,
  | 'requestAccounts'
  | 'getAccounts'
  | 'disconnect'
  | 'getPublicKey'
  | 'getAddresses'
  | 'getBalance'
  | 'getBalanceV2'
  | 'getInscriptions'
  | 'getBitcoinUtxos'
  | 'getVersion'
>

export const accountHandlers: Record<AccountMethod, ProviderHandler> = {
  requestAccounts: async (origin, _params, requesterGone) => [
    (await requestSiteAddresses(origin, 'none', requesterGone)).account,
  ],
  getAccounts: async (origin) => {
    try {
      const wallet = await connectedRecord(origin)
      return [(await checkedPrimary(wallet, origin)).address]
    } catch (error) {
      const { code } = failureOf(error)
      if (code === providerErrorCodes.unauthorized || code === providerErrorCodes.locked) return []
      throw error
    }
  },
  disconnect: async (origin) => {
    if (!(await isUnlocked())) throw lockedError()
    if (await disconnectEverywhere(origin)) await announceDisconnect(origin)

    return null
  },
  getPublicKey: async (origin) => {
    const wallet = await connectedRecord(origin)

    if (wallet.record.kind === 'miniscript') throw scriptWalletError()

    return publicKeyOf(await checkedPrimary(wallet, origin))
  },
  getAddresses: async (origin): Promise<ProviderAddress[]> =>
    (await siteAddresses(await connectedRecord(origin), 'required', origin)).addresses,
  getBalance: async (origin): Promise<Balance> => {
    const { snapshot } = (await connectedSync(origin)).sync
    const total = Number(snapshot.balances.total)
    const unconfirmed = snapshot.utxos
      .filter((utxo) => utxo.confirmations === 0)
      .reduce((sum, utxo) => sum + Number(utxo.value), 0)

    return { confirmed: total - unconfirmed, unconfirmed, total }
  },
  getBalanceV2: async (origin): Promise<BalanceV2> => {
    const { balances } = (await connectedSync(origin)).sync.snapshot
    const total = Number(balances.total)
    const available = Number(balances.available)

    return { available, unavailable: total - available, total }
  },
  getInscriptions: async (origin, params): Promise<InscriptionPage> => {
    const { cursor, size } = pageOf(params)
    const { wallet, sync } = await connectedSync(origin)
    const { inscriptions } = sync.snapshot
    // The built-in ord server's, whatever server the wallet reads: a custom one's address can say
    // who runs it, and where.
    const builtInOrd = createOrdClient(defaultEndpoints[wallet.network].ordUrl)

    return {
      total: inscriptions.length,
      list: inscriptions.slice(cursor, cursor + size).map((inscription) => ({
        inscriptionId: inscription.id,
        inscriptionNumber: inscription.number,
        address: inscription.address,
        output: inscription.outpoint,
        outputValue: Number(inscription.postage),
        contentType: inscription.contentType,
        content: builtInOrd.contentUrl(inscription.id),
        preview: builtInOrd.previewUrl(inscription.id),
      })),
    }
  },
  // Only coins a send may spend, the same gate Send uses.
  getBitcoinUtxos: async (origin, params): Promise<ProviderUtxo[]> => {
    const { cursor, size } = pageOf(params)

    const wallet = await connectedRecord(origin)
    if (wallet.record.kind === 'miniscript') throw scriptWalletError()

    const sync = await syncForWallet(wallet)

    // Plain bitcoin only: a coin carrying inscriptions would move them.
    const coins = (await spendableCoins(sync, minimumFeeRate, null)).filter(
      (coin) => !carriesInscriptions(coin),
    )

    await readSiteAccount(wallet, origin)
    return coins.slice(cursor, cursor + size).map(providerUtxoOf)
  },
  getVersion: async () => browser.runtime.getManifest().version,
}

export function providerUtxoOf(coin: WalletUtxo): ProviderUtxo {
  return {
    txid: coin.txid,
    vout: coin.vout,
    satoshis: Number(coin.value),
    scriptPk: coin.scriptPubKey,
    address: coin.address,
    pubkey: publicKeyOf(coin),
  }
}

// Resolve the addresses the site asked for before granting it access. A WBIP payment read can
// sync the wallet and change the protected account the Connect window showed.
export async function requestSiteAddresses(
  origin: string,
  paymentMode: 'required' | 'none',
  requesterGone: AbortSignal,
) {
  const lockedSince = watchForLock()
  if (await isUnlocked()) {
    const { record, network, sites } = await activeSite()
    requireSameSession(lockedSince)
    if (record && sites.includes(origin)) {
      return siteAddresses({ record, network, lockedSince }, paymentMode, origin)
    }
  }

  let shown: Awaited<ReturnType<typeof connectView>> | null = null
  const result = await requestApproval(
    {
      origin,
      reasonsFor: 'trusted portals',
      viewKind: 'connect',
      view: async () => {
        shown = null
        shown = await connectView(origin)
        return shown
      },
      perform: async ({ walletId, existingConnectionOnly }) => {
        if (!shown || shown.walletId !== walletId) throw switchedError()

        const lockedSince = watchForLock()
        const { network, account } = shown
        if (existingConnectionOnly || account === null) {
          // Close the unlock window. The ordinary site read checks the grant and reports its error.
          return async () => {
            const wallet = await connectedRecord(origin)
            requireSameSession(lockedSince)
            if (wallet.record.id !== walletId || wallet.network !== network) throw switchedError()
            return siteAddresses(wallet, paymentMode, origin)
          }
        }

        const record = await requireActiveSite(walletId, network)
        const wallet = { record, network, lockedSince }
        const result = await siteAddresses(wallet, paymentMode, undefined, account)
        await connectSite(wallet, origin, account)
        return result
      },
    },
    requesterGone,
  )
  return typeof result === 'function' ? result() : result
}

// The protected account needs only its own confirmed history. A payment address also needs a sync.
export async function siteAddresses(
  wallet: ConnectedWallet,
  paymentMode: 'required' | 'if-available' | 'none',
  origin?: string,
  shownAccount?: string,
): Promise<{ wallet: ConnectedWallet; account: string; addresses: ProviderAddress[] }> {
  const addresses = paymentMode === 'none' ? null : (await syncForWallet(wallet)).addresses
  const ordinals = await checkedPrimary(wallet, origin)
  if (shownAccount !== undefined) requireShownAccount(shownAccount, ordinals.address)
  const result = {
    wallet,
    account: ordinals.address,
    addresses: [providerAddress(ordinals, 'ordinals')],
  }
  if (!addresses) return result

  const receive = await siteReceiveAddresses({ ...wallet, addresses }, (state) => {
    const account = authorizedSiteAccount(wallet, state, origin)
    requireShownAccount(ordinals.address, primaryOrdinalsAddress(addresses, account).address)
  })

  if (origin !== undefined) await readSiteAccount(wallet, origin, ordinals.address)
  requireSameSession(wallet.lockedSince)
  if (!receive) throw new Error('Saffron has not synced this wallet yet. Try again.')
  if (receive.payment) {
    const payment = addresses.payment('receive', receive.paymentIndex)
    result.addresses.push(providerAddress(payment, 'payment'))
  } else if (paymentMode === 'required') throw new Error(receiveWindowFullMessage)

  return result
}

function providerAddress(
  address: WalletAddress,
  purpose: ProviderAddress['purpose'],
): ProviderAddress {
  return { address: address.address, publicKey: publicKeyOf(address), purpose }
}

// Reads answer from a sync as recent as Home's, so a page that asks often doesn't add syncs.
async function connectedSync(
  origin: string,
): Promise<{ wallet: ConnectedWallet; sync: SyncResult }> {
  const wallet = await connectedRecord(origin)
  const sync = await syncForWallet(wallet)
  await readSiteAccount(wallet, origin)
  return { wallet, sync }
}

async function syncForWallet(wallet: ConnectedWallet): Promise<SyncResult> {
  const sync = await recentSyncResult(browsingSyncMilliseconds).catch((error: unknown) => {
    if (error instanceof LockedError || wallet.lockedSince()) throw lockedError()

    throw new ProviderError(chainFailure)
  })

  if (sync.walletId !== wallet.record.id || sync.network !== wallet.network) {
    throw new Error(otherWalletMessage)
  }

  return sync
}

// A miniscript address has no single key, so it gets none.
export function publicKeyOf({ spend }: Pick<WalletAddress, 'spend'>): string {
  return spend.kind === 'key' ? spend.publicKey : ''
}
