import {
  type CommonNetwork,
  ProviderError,
  type ProviderEventName,
  saffronProviderId,
  type WbipAddListener,
  type WbipError,
  type WbipEventName,
  type WbipEvents,
  type WbipProvider,
  type WbipRequest,
  wbipCodeOf,
  wbipErrorCodes,
  wbipMethods,
  wbipNetworkNames,
} from '@saffron/provider'
import icon from '../../public/icon/48.png?inline'
import { type BridgeMethod, wbipMethod } from './provider-messages'

type Listener = (...values: never[]) => void

type PageEvents = {
  call: (method: BridgeMethod, params: unknown) => Promise<unknown>
  listen: (event: ProviderEventName, listener: Listener) => void
  unlisten: (event: ProviderEventName, listener: Listener) => void
}

type WbipSource<Name extends WbipEventName> = {
  event: ProviderEventName
  read: (...values: never[]) => WbipEvents[Name]
}

const sources: { [Name in WbipEventName]: WbipSource<Name> } = {
  accountChange: { event: 'accountsChanged', read: () => ({ type: 'accountChange' }) },
  networkChange: {
    event: 'networkChanged',
    read: (network: CommonNetwork) => ({
      type: 'networkChange',
      bitcoin: { name: wbipNetworkNames[network] },
    }),
  },
  disconnect: { event: 'disconnect', read: () => ({ type: 'disconnect' }) },
}

// window.saffron's request and addListener, over the page's own calls and events.
export function wbipInterface({ call, listen, unlisten }: PageEvents): {
  request: WbipRequest
  addListener: WbipAddListener
} {
  const request = (async (method: string, params: unknown) => {
    const id = crypto.randomUUID()

    try {
      return { jsonrpc: '2.0', id, result: await call(wbipMethod, { method, params }) }
    } catch (error) {
      return { jsonrpc: '2.0', id, error: wbipErrorOf(error) }
    }
  }) as WbipRequest

  const addListener = ((...given: unknown[]) => {
    const [eventName, callback] =
      given.length === 1
        ? [(given[0] as { eventName?: unknown }).eventName, (given[0] as { cb?: unknown }).cb]
        : given

    if (typeof eventName !== 'string' || !Object.hasOwn(sources, eventName)) {
      throw new Error(`Saffron has no ${eventName} event`)
    }
    if (typeof callback !== 'function') throw new Error('Pass a function to call')

    const source = sources[eventName as WbipEventName]
    const listener = (...values: never[]) => callback(source.read(...values))

    listen(source.event, listener)

    return () => unlisten(source.event, listener)
  }) as WbipAddListener

  return { request, addListener }
}

// WBIP004 discovery. The spec names one list and some connector libraries read an older one, so
// Saffron joins both, and leaves a name another script set to something else alone.
export function registerWbip(): void {
  const entry: WbipProvider = Object.freeze({
    id: saffronProviderId,
    name: 'Saffron',
    icon,
    methods: Object.freeze([...wbipMethods]),
  })
  const registry = window as unknown as Record<string, unknown>

  for (const name of ['wbip_providers', 'btc_providers']) {
    const list = registry[name]

    if (Array.isArray(list)) list.push(entry)
    else if (list === undefined) registry[name] = [entry]
  }
}

function wbipErrorOf(error: unknown): WbipError {
  if (error instanceof ProviderError) {
    return { code: wbipCodeOf(error.code), message: error.message }
  }

  return {
    code: wbipErrorCodes.internal,
    message: error instanceof Error ? error.message : String(error),
  }
}
