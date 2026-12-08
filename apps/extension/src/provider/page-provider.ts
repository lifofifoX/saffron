import {
  commonParameters,
  type MarketAccount,
  ProviderError,
  type ProviderEventName,
  type ProviderEvents,
  type ProviderMethod,
  providerEventNames,
  type SaffronProvider,
  type SaffronRequests,
  saffronProviderId,
  type WalletInfo,
} from '@saffron/provider'
import {
  type BridgeMethod,
  isPageEvent,
  isPageResponse,
  listenMethod,
  type PageRequest,
} from './provider-messages'
import { registerWbip, wbipInterface } from './wbip-page'

type Waiting = { resolve: (result: unknown) => void; reject: (error: ProviderError) => void }
type Listener = (...values: never[]) => void

// Saffron's own methods, for its portal, each taking one options object.
const optionMethods = [
  'signMarketMessages',
  'getMarketDestinations',
  'getMarketFundingUtxos',
  'signMarketPackage',
  'getMiniscriptKey',
  'addMiniscriptWallet',
  'openMiniscriptWallet',
  'proveMiniscriptHandoff',
  'openMiniscriptDraft',
  'keepMiniscriptInviteLink',
  'signMiniscriptTransaction',
  'signInToPortal',
  'proveMiniscriptKey',
  'setUpMiniscriptWallet',
] as const satisfies readonly ProviderMethod[]

// Runs in the page's own world, so it can't reach Chrome. It hands each call to the bridge.
export function installProvider(): void {
  if (document.contentType !== 'text/html') return

  const existing = Object.getOwnPropertyDescriptor(window, saffronProviderId)

  if (existing && !existing.configurable) return

  const waiting = new Map<string, Waiting>()
  const listeners = new Map<ProviderEventName, Set<Listener>>()
  let listening = false

  window.addEventListener('message', (event) => {
    if (event.source !== window) return

    if (isPageEvent(event.data)) {
      for (const listener of listeners.get(event.data.event) ?? []) {
        hear(listener as (...values: unknown[]) => void, event.data.values)
      }
      return
    }

    if (!isPageResponse(event.data)) return

    const call = waiting.get(event.data.id)

    if (!call) return

    waiting.delete(event.data.id)

    if (event.data.ok) call.resolve(event.data.result)
    else call.reject(new ProviderError(event.data.error))
  })

  function request(method: BridgeMethod, params: unknown): Promise<unknown> {
    const id = crypto.randomUUID()
    const message: PageRequest = { target: 'saffron-bridge', id, method, params }

    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject })
      window.postMessage(message, window.location.origin)
    })
  }

  const common = Object.fromEntries(
    Object.entries(commonParameters).map(([method, names]) => [
      method,
      (...values: unknown[]) =>
        request(
          method as ProviderMethod,
          Object.fromEntries(names.map((name, position) => [name, values[position]])),
        ),
    ]),
  )
  const optionCalls = Object.fromEntries(
    optionMethods.map((method) => [method, (options: unknown) => request(method, options)]),
  )

  function listen(event: ProviderEventName, listener: Listener): void {
    if (!providerEventNames.includes(event)) throw new Error(`Saffron has no ${event} event`)

    const named = listeners.get(event) ?? new Set()

    named.add(listener)
    listeners.set(event, named)

    // Saffron learns this page wants events once, so it hears them without calling first.
    if (!listening) {
      listening = true
      request(listenMethod, null).catch(() => undefined)
    }
  }

  function unlisten(event: ProviderEventName, listener: Listener): void {
    listeners.get(event)?.delete(listener)
  }

  const provider: SaffronProvider = Object.freeze({
    ...(common as Pick<SaffronRequests, keyof typeof commonParameters>),
    ...(optionCalls as Pick<SaffronRequests, (typeof optionMethods)[number]>),
    getMarketAccount: () => request('getMarketAccount', null) as Promise<MarketAccount>,
    getWalletInfo: () => request('getWalletInfo', null) as Promise<WalletInfo>,
    ...wbipInterface({ call: request, listen, unlisten }),
    isSaffron: true as const,
    on<Name extends ProviderEventName>(event: Name, listener: ProviderEvents[Name]) {
      listen(event, listener)

      return provider
    },
    removeListener<Name extends ProviderEventName>(event: Name, listener: ProviderEvents[Name]) {
      unlisten(event, listener)

      return provider
    },
  })

  Object.defineProperty(window, saffronProviderId, {
    value: provider,
    enumerable: true,
    writable: false,
    configurable: false,
  })
  registerWbip()
}

// One listener that throws doesn't keep the others from hearing the event; its error still reaches
// the page, as an event listener's would.
function hear(listener: (...values: unknown[]) => void, values: unknown[]): void {
  try {
    listener(...values)
  } catch (error) {
    queueMicrotask(() => {
      throw error
    })
  }
}
