import type { ChainEndpoints } from '@saffron/chain'
import { browser } from 'wxt/browser'
import { endpointHostPatterns } from '../config/network'

// The service worker saves custom servers only with access to both hosts, and the popup warns
// before Chrome asks for it, since Chrome closes the popup to ask.
export function hasHostAccess(endpoints: ChainEndpoints): Promise<boolean> {
  return browser.permissions.contains({ origins: endpointHostPatterns(endpoints) })
}
