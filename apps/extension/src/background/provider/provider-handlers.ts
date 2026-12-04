import type { ProviderMethod } from '@saffron/provider'
import { accountHandlers } from './account-handlers'
import { marketHandlers } from './market-handlers'
import { messageHandlers } from './message-handlers'
import { miniscriptHandlers } from './miniscript-handlers'
import { networkHandlers } from './network-handlers'
import { portalHandlers } from './portal-handlers'
import type { ProviderHandler } from './provider-params'
import { psbtHandlers } from './psbt-handlers'
import { sendHandlers } from './send-handlers'
import { walletInfoHandlers } from './wallet-info-handlers'

// What each provider method checks before and after approval, by method.
export const providerHandlers: Record<ProviderMethod, ProviderHandler> = {
  ...accountHandlers,
  ...marketHandlers,
  ...networkHandlers,
  ...messageHandlers,
  ...psbtHandlers,
  ...sendHandlers,
  ...walletInfoHandlers,
  ...miniscriptHandlers,
  ...portalHandlers,
}
