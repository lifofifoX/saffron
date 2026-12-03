// The WBIP request interface, as connector libraries call it: request(method, params) answers a
// JSON-RPC 2.0 response and never rejects.

import type { CommonNetwork } from './common'
import { type ProviderErrorCode, providerErrorCodes } from './errors'

export type WbipNetworkName = 'Mainnet' | 'Regtest'

// The name of Saffron's object on the page, which is also its WBIP004 id: connector libraries find
// the provider by looking that id up on window.
export const saffronProviderId = 'saffron'

export const wbipNetworkNames: Record<CommonNetwork, WbipNetworkName> = {
  livenet: 'Mainnet',
  regtest: 'Regtest',
}

export type WbipPurpose = 'ordinals' | 'payment'

export type WbipAddressType = 'p2tr' | 'p2wpkh' | 'p2wsh' | 'p2sh' | 'p2pkh'

export type WbipWalletType = 'software' | 'ledger'

export type WbipAddress = {
  address: string
  publicKey: string // hex: x-only for Taproot, else 33-byte compressed
  purpose: WbipPurpose
  addressType: WbipAddressType
  walletType: WbipWalletType
}

export type WbipNetwork = { bitcoin: { name: WbipNetworkName } }

export type WbipAccount = {
  id: string
  addresses: WbipAddress[]
  walletType: WbipWalletType
  network: WbipNetwork
}

export type WbipMessageProtocol = 'ECDSA' | 'BIP322'

export type WbipMessage = { address: string; message: string; protocol?: WbipMessageProtocol }

export type WbipSignedMessage = {
  signature: string
  messageHash: string // hex
  address: string
  protocol: WbipMessageProtocol
}

type NoParams = null | undefined

// Purposes Saffron has no address for, such as stacks, are left out of the answer.
type AddressRequest = { purposes: string[]; message?: string }

export type WbipRequests = {
  getInfo: { params: NoParams; result: { version: string; methods: string[]; supports: string[] } }
  wallet_connect: {
    params: { addresses?: string[]; network?: string; message?: string } | NoParams
    result: WbipAccount
  }
  wallet_getAccount: { params: NoParams; result: WbipAccount }
  wallet_disconnect: { params: NoParams; result: null }
  wallet_renouncePermissions: { params: NoParams; result: null }
  wallet_getNetwork: { params: NoParams; result: WbipNetwork }
  wallet_changeNetwork: { params: { name: WbipNetworkName }; result: null }
  getAccounts: { params: AddressRequest; result: WbipAddress[] }
  getAddresses: {
    params: AddressRequest
    result: { addresses: WbipAddress[]; network: WbipNetwork }
  }
  getBalance: {
    params: NoParams
    result: { confirmed: string; unconfirmed: string; total: string }
  }
  signMessage: { params: WbipMessage; result: WbipSignedMessage }
  signMultipleMessages: {
    params: WbipMessage[]
    result: (WbipSignedMessage & { message: string })[]
  }
  signPsbt: {
    params: { psbt: string; signInputs?: Record<string, number[]>; broadcast?: boolean }
    result: { psbt: string; txid?: string }
  }
  sendTransfer: {
    params: { recipients: { address: string; amount: number }[] } // one recipient
    result: { txid: string }
  }
  ord_sendInscriptions: {
    params: { transfers: { address: string; inscriptionId: string }[] } // one transfer
    result: { txid: string }
  }
}

export type WbipMethod = keyof WbipRequests

export const wbipMethods: readonly WbipMethod[] = [
  'getInfo',
  'wallet_connect',
  'wallet_getAccount',
  'wallet_disconnect',
  'wallet_renouncePermissions',
  'wallet_getNetwork',
  'wallet_changeNetwork',
  'getAccounts',
  'getAddresses',
  'getBalance',
  'signMessage',
  'signMultipleMessages',
  'signPsbt',
  'sendTransfer',
  'ord_sendInscriptions',
]

export type WbipError = { code: number; message: string }

export type WbipResponse<Result> = { jsonrpc: '2.0'; id: string } & (
  | { result: Result }
  | { error: WbipError }
)

export const wbipErrorCodes = {
  userRejection: -32000,
  methodNotSupported: -32001,
  accessDenied: -32002,
  internal: -32603,
} as const

// Saffron's codes as WBIP callers read them. -32002 means access denied there, so a request
// already waiting answers as an internal error; the rest keep their code, -1005 included, since
// WBIP has none that says a payment may have gone out.
export function wbipCodeOf(code: ProviderErrorCode): number {
  switch (code) {
    case providerErrorCodes.userRejected:
      return wbipErrorCodes.userRejection
    case providerErrorCodes.unauthorized:
      return wbipErrorCodes.accessDenied
    case providerErrorCodes.unsupported:
      return wbipErrorCodes.methodNotSupported
    case providerErrorCodes.requestPending:
      return wbipErrorCodes.internal
    default:
      return code
  }
}

// The events carry no addresses: a caller that hears accountChange asks wallet_getAccount.
export type WbipEvents = {
  accountChange: { type: 'accountChange' }
  networkChange: { type: 'networkChange'; bitcoin: { name: WbipNetworkName } }
  disconnect: { type: 'disconnect' }
}

export type WbipEventName = keyof WbipEvents

export type WbipListener<Name extends WbipEventName> = (event: WbipEvents[Name]) => void

export type WbipRequest = <Method extends WbipMethod>(
  method: Method,
  params: WbipRequests[Method]['params'],
) => Promise<WbipResponse<WbipRequests[Method]['result']>>

// Both forms WBIP callers use. Each answers a function that removes the listener.
export type WbipAddListener = {
  <Name extends WbipEventName>(listener: { eventName: Name; cb: WbipListener<Name> }): () => void
  <Name extends WbipEventName>(eventName: Name, cb: WbipListener<Name>): () => void
}

// Saffron's WBIP004 entry in window.wbip_providers and window.btc_providers. The id is where the
// provider is on window.
export type WbipProvider = {
  id: string
  name: string
  icon: string // a data URI
  methods: readonly string[]
}
