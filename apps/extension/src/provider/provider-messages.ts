import type { ProviderEventName, ProviderFailure, ProviderMethod } from '@saffron/provider'

// The page script, the bridge and the service worker talk in these shapes. The page is never
// trusted: the service worker takes the site's origin from Chrome, not from any message.

export const providerPortName = 'saffron-provider'
export const approvalPortName = 'saffron-approval'

// Not methods: a page that listens for events asks Saffron to send them to it, and a WBIP call
// comes as { method, params }.
export const listenMethod = 'listen'
export const wbipMethod = 'wbip'

export type BridgeMethod = ProviderMethod | typeof listenMethod | typeof wbipMethod

export type ProviderCall = { method: string; params: unknown }

export type ProviderAnswer = { ok: true; result: unknown } | { ok: false; error: ProviderFailure }

export type PageRequest = ProviderCall & { target: 'saffron-bridge'; id: string }

export type PageResponse = ProviderAnswer & { target: 'saffron-page'; id: string }

// From the service worker to the bridge of one page, which passes it on only on that site.
export type SiteEvent = {
  target: 'saffron-site-event'
  origin: string
  event: ProviderEventName
  values: unknown[]
}

export type PageEvent = {
  target: 'saffron-page-event'
  event: ProviderEventName
  values: unknown[]
}

export function isPageRequest(data: unknown): data is PageRequest {
  return isTargeted(data, 'saffron-bridge') && typeof (data as PageRequest).method === 'string'
}

export function isPageResponse(data: unknown): data is PageResponse {
  return isTargeted(data, 'saffron-page')
}

export function isSiteEvent(data: unknown): data is SiteEvent {
  if (typeof data !== 'object' || data === null) return false

  const message = data as Partial<SiteEvent>

  return (
    message.target === 'saffron-site-event' &&
    typeof message.origin === 'string' &&
    typeof message.event === 'string' &&
    Array.isArray(message.values)
  )
}

export function isPageEvent(data: unknown): data is PageEvent {
  if (typeof data !== 'object' || data === null) return false

  const message = data as Partial<PageEvent>

  return (
    message.target === 'saffron-page-event' &&
    typeof message.event === 'string' &&
    Array.isArray(message.values)
  )
}

function isTargeted(data: unknown, target: string): boolean {
  if (typeof data !== 'object' || data === null) return false

  const message = data as { target?: unknown; id?: unknown }

  return message.target === target && typeof message.id === 'string'
}
