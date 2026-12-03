import { networks, parseAddress } from '@saffron/core'
import {
  type Balance,
  type ProviderAddress,
  type WbipAccount,
  type WbipAddress,
  type WbipMethod,
  type WbipNetwork,
  type WbipPurpose,
  wbipMethods,
  wbipNetworkNames,
} from '@saffron/provider'
import { buildNetwork } from '../../config/network'
import type { WalletNetwork } from '../../shared/wallet-types'
import type { WalletRecord } from '../state/wallet-state'
import { accountHandlers, requestSiteAddresses, siteAddresses } from './account-handlers'
import { connectedRecord } from './connections'
import { commonNetworkOf, requireOwnNetwork } from './provider-networks'
import { invalidParams, optionsOf, type ProviderHandler } from './provider-params'
import { wbipSigningHandlers } from './wbip-signing'

const purposes: WbipPurpose[] = ['ordinals', 'payment']

// Each WBIP method answers from the common method that does the same, with WBIP's names and
// shapes; each window is the one the common method opens.
export const wbipHandlers: Record<WbipMethod, ProviderHandler> = {
  getInfo: async (origin, _params, requesterGone) => ({
    version: await accountHandlers.getVersion(origin, null, requesterGone),
    methods: [...wbipMethods],
    supports: [],
  }),
  wallet_connect: async (origin, params, requesterGone) => {
    const { addresses, network } = params === null || params === undefined ? {} : optionsOf(params)

    if (network !== undefined) requireNetwork(network)

    return connectedAccount(
      origin,
      addresses === undefined ? purposes : purposesOf(addresses),
      requesterGone,
    )
  },
  wallet_getAccount: async (origin) =>
    wbipAccount(
      await siteAddresses(await connectedRecord(origin), 'if-available', origin),
      purposes,
    ),
  wallet_disconnect: async (origin, _params, requesterGone) =>
    accountHandlers.disconnect(origin, null, requesterGone),
  wallet_renouncePermissions: async (origin, _params, requesterGone) =>
    accountHandlers.disconnect(origin, null, requesterGone),
  wallet_getNetwork: async () => wbipNetworkOf(buildNetwork()),
  wallet_changeNetwork: async (_origin, params) => {
    requireNetwork(optionsOf(params).name)

    return null
  },
  getAccounts: async (origin, params, requesterGone) =>
    (await connectedAccount(origin, purposesOf(optionsOf(params).purposes), requesterGone))
      .addresses,
  getAddresses: async (origin, params, requesterGone) => {
    const { addresses, network } = await connectedAccount(
      origin,
      purposesOf(optionsOf(params).purposes),
      requesterGone,
    )

    return { addresses, network }
  },
  getBalance: async (origin, _params, requesterGone) => {
    const { confirmed, unconfirmed, total } = (await accountHandlers.getBalance(
      origin,
      null,
      requesterGone,
    )) as Balance

    return { confirmed: String(confirmed), unconfirmed: String(unconfirmed), total: String(total) }
  },
  ...wbipSigningHandlers,
}

// getAccounts and getAddresses connect first too, as WBIP callers expect.
async function connectedAccount(
  origin: string,
  asked: WbipPurpose[],
  requesterGone: AbortSignal,
): Promise<WbipAccount> {
  return wbipAccount(
    await requestSiteAddresses(
      origin,
      asked.includes('payment') ? 'required' : 'none',
      requesterGone,
    ),
    asked,
  )
}

function wbipAccount(
  { wallet, account, addresses }: Awaited<ReturnType<typeof siteAddresses>>,
  asked: WbipPurpose[],
): WbipAccount {
  const walletType = walletTypeOf(wallet.record)

  return {
    id: account,
    addresses: addresses
      .filter(({ purpose }) => asked.includes(purpose))
      .map((address) => wbipAddressOf(address, wallet.network, walletType)),
    walletType,
    network: wbipNetworkOf(wallet.network),
  }
}

function wbipAddressOf(
  { address, publicKey, purpose }: ProviderAddress,
  network: WalletNetwork,
  walletType: WbipAddress['walletType'],
): WbipAddress {
  const { outputType } = parseAddress(address, networks[network])

  return {
    address,
    publicKey: outputType === 'p2tr' ? publicKey.slice(2) : publicKey,
    purpose,
    addressType: outputType,
    walletType,
  }
}

function walletTypeOf(record: WalletRecord): WbipAddress['walletType'] {
  return record.kind === 'ledger' ? 'ledger' : 'software'
}

function wbipNetworkOf(network: WalletNetwork): WbipNetwork {
  return { bitcoin: { name: wbipNetworkNames[commonNetworkOf(network)] } }
}

// Purposes Saffron has no address for, such as stacks, are left out.
function purposesOf(value: unknown): WbipPurpose[] {
  if (!Array.isArray(value) || !value.every((purpose) => typeof purpose === 'string')) {
    throw invalidParams('Pass a list of address purposes')
  }

  return purposes.filter((purpose) => value.includes(purpose))
}

// A site connects on the network Saffron runs.
function requireNetwork(name: unknown): void {
  requireOwnNetwork(
    name,
    wbipNetworkNames[commonNetworkOf(buildNetwork())],
    'Pass the name of a network',
  )
}
