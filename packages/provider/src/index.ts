// window.saffron, as the extension provides it and pages call it. See docs/provider-api.md.

import type { CommonRequests } from './common'
import type { ProviderEventName, ProviderEvents } from './events'
import type { MarketRequests } from './market'
import type { MiniscriptRequests } from './miniscript'
import type { PortalRequests } from './portal'
import type { WalletInfoRequests } from './wallet-info'
import type { WbipAddListener, WbipRequest } from './wbip'

export * from './common'
export * from './errors'
export * from './events'
export * from './market'
export * from './miniscript'
export * from './portal'
export * from './wallet-info'
export * from './wbip'

export type SaffronRequests = CommonRequests &
  WalletInfoRequests &
  MarketRequests &
  MiniscriptRequests &
  PortalRequests

export type ProviderMethod = keyof SaffronRequests

export type SaffronProvider = SaffronRequests & {
  readonly isSaffron: true
  request: WbipRequest
  addListener: WbipAddListener
  on<Name extends ProviderEventName>(event: Name, listener: ProviderEvents[Name]): SaffronProvider
  removeListener<Name extends ProviderEventName>(
    event: Name,
    listener: ProviderEvents[Name],
  ): SaffronProvider
}
