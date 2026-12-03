import { ProviderError, providerErrorCodes, wbipErrorCodes, wbipMethods } from '@saffron/provider'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { wbipMethod } from '../src/provider/provider-messages'
import { registerWbip, wbipInterface } from '../src/provider/wbip-page'
import './popup-render'

type Listener = (...values: never[]) => void

function pageWith(call: (method: string, params: unknown) => Promise<unknown>) {
  const listeners = new Map<string, Set<Listener>>()

  return {
    listeners,
    emit: (event: string, ...values: unknown[]) => {
      for (const listener of listeners.get(event) ?? []) {
        ;(listener as (...given: unknown[]) => void)(...values)
      }
    },
    wbip: wbipInterface({
      call,
      listen: (event, listener) => {
        listeners.set(event, (listeners.get(event) ?? new Set()).add(listener))
      },
      unlisten: (event, listener) => listeners.get(event)?.delete(listener),
    }),
  }
}

const registry = window as unknown as Record<string, unknown>

afterEach(() => {
  Reflect.deleteProperty(registry, 'btc_providers')
  Reflect.deleteProperty(registry, 'wbip_providers')
})

describe('request', () => {
  it('sends the call as one WBIP message, and answers a JSON-RPC result', async () => {
    const call = vi.fn(async () => ({ bitcoin: { name: 'Regtest' } }))
    const { wbip } = pageWith(call)

    expect(await wbip.request('wallet_getNetwork', null)).toEqual({
      jsonrpc: '2.0',
      id: expect.any(String),
      result: { bitcoin: { name: 'Regtest' } },
    })
    expect(call).toHaveBeenCalledWith(wbipMethod, { method: 'wallet_getNetwork', params: null })
  })

  it.each([
    [providerErrorCodes.userRejected, wbipErrorCodes.userRejection],
    [providerErrorCodes.unauthorized, wbipErrorCodes.accessDenied],
    [providerErrorCodes.unsupported, wbipErrorCodes.methodNotSupported],
    [providerErrorCodes.requestPending, wbipErrorCodes.internal],
    [providerErrorCodes.unsupportedNetwork, providerErrorCodes.unsupportedNetwork],
    [providerErrorCodes.broadcastUnknown, providerErrorCodes.broadcastUnknown],
  ])('answers Saffron’s %i as WBIP’s %i, never rejecting', async (code, wbipCode) => {
    const { wbip } = pageWith(async () => {
      throw new ProviderError({ code, message: 'No' })
    })

    expect(await wbip.request('getBalance', null)).toEqual({
      jsonrpc: '2.0',
      id: expect.any(String),
      error: { code: wbipCode, message: 'No' },
    })
  })

  it('answers a call the page couldn’t send as an internal error', async () => {
    const { wbip } = pageWith(async () => {
      throw new Error('could not be cloned')
    })

    expect(await wbip.request('getBalance', null)).toMatchObject({
      error: { code: wbipErrorCodes.internal, message: 'could not be cloned' },
    })
  })
})

describe('addListener', () => {
  it('passes on the events in WBIP shapes, in both forms, until removed', () => {
    const { wbip, emit } = pageWith(async () => null)
    const heard: unknown[] = []
    const stopAccounts = wbip.addListener({
      eventName: 'accountChange',
      cb: (event) => heard.push(event),
    })

    wbip.addListener('networkChange', (event) => heard.push(event))
    wbip.addListener('disconnect', (event) => heard.push(event))
    emit('accountsChanged', ['bcrt1p'])
    emit('networkChanged', 'livenet')
    emit('disconnect')
    stopAccounts()
    emit('accountsChanged', [])

    expect(heard).toEqual([
      { type: 'accountChange' },
      { type: 'networkChange', bitcoin: { name: 'Mainnet' } },
      { type: 'disconnect' },
    ])
  })

  it('refuses an event WBIP doesn’t have, or no function', () => {
    const { wbip } = pageWith(async () => null)

    expect(() => wbip.addListener('accountsChanged' as never, () => undefined)).toThrow(
      'Saffron has no accountsChanged event',
    )
    expect(() => wbip.addListener('disconnect', undefined as never)).toThrow()
  })
})

describe('registerWbip', () => {
  it('joins both registries, after entries already there', () => {
    const other = { id: 'other', name: 'Other' }

    registry.btc_providers = [other]
    registerWbip()

    const entry = {
      id: 'saffron',
      name: 'Saffron',
      icon: expect.stringMatching(/^data:image\/png;base64,/),
      methods: wbipMethods,
    }

    expect(registry.btc_providers).toEqual([other, entry])
    expect(registry.wbip_providers).toEqual([entry])
  })

  it('leaves a registry another script set to something else alone', () => {
    registry.wbip_providers = 'taken'
    registerWbip()

    expect(registry.wbip_providers).toBe('taken')
  })
})
