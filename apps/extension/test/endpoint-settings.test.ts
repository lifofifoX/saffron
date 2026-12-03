import { defaultEndpoints } from '@saffron/chain'
import { h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { OperationRequest, OperationResponse } from '../src/messaging/operations'
import type { Settings } from '../src/shared/wallet-types'
import { EndpointSettings, popupClosesMessage } from '../src/ui/pages/popup/endpoint-settings'
import { serverDraft } from '../src/ui/stores/server-draft'
import { surface } from '../src/ui/stores/surface'
import { buttonNamed, click, inputEvent, screen, serve, settle, show } from './popup-render'

const builtIn: Settings = {
  network: 'regtest',
  autoLockMinutes: 15,
  toolbarOpens: 'popup',
  endpoints: {},
  trustedPortals: [],
  defaultPortal: null,
  collections: true,
  inscriptionAddresses: 'primary',
}
const custom = { esploraUrl: 'https://esplora.example.com', ordUrl: 'https://ord.example.com' }

let grantedOrigins: Set<string>
let requestedOrigins: string[][]
let requests: OperationRequest[]
let saveResponse: OperationResponse

async function type(label: string, value: string): Promise<void> {
  const field = screen().querySelector(`input[id="${labelFor(label)}"]`) as HTMLInputElement

  field.value = value
  await act(() => {
    field.dispatchEvent(inputEvent())
  })
}

function labelFor(text: string): string {
  const label = [...screen().querySelectorAll('label')].find((item) => item.textContent === text)

  return label?.getAttribute('for') ?? ''
}

function saves(): OperationRequest[] {
  return requests.filter((request) => request.operation === 'settings.setEndpoints')
}

function fieldValues(): string[] {
  return [...screen().querySelectorAll('input')].map((field) => field.value)
}

beforeEach(() => {
  fakeBrowser.reset()
  serverDraft.value = null
  surface.value = 'popup'
  grantedOrigins = new Set()
  requestedOrigins = []
  fakeBrowser.permissions.contains = async ({ origins = [] }) =>
    origins.every((origin) => grantedOrigins.has(origin))
  fakeBrowser.permissions.request = async ({ origins = [] }) => {
    requestedOrigins.push(origins)

    return true
  }
  saveResponse = { ok: true, result: { problems: [] } }
  requests = serve((request) =>
    request.operation === 'settings.setEndpoints' ? saveResponse : { ok: true, result: null },
  ).requests
})

afterEach(async () => {
  await show(null)
})

describe('the Servers settings', () => {
  it('shows the built-in servers, and saves only a changed, valid pair', async () => {
    await show(h(EndpointSettings, { settings: builtIn }))

    const fields = [...screen().querySelectorAll('input')].map((field) => field.value)

    expect(fields).toEqual([defaultEndpoints.regtest.esploraUrl, defaultEndpoints.regtest.ordUrl])
    expect(buttonNamed('Save')).toBeUndefined()
    expect(buttonNamed('Use built-in servers')).toBeUndefined()

    await type('ord URL', 'http://ord.example.com')

    expect(screen().textContent).toContain('Use https, except for a server on your own network')
    expect(buttonNamed('Save')?.hasAttribute('disabled')).toBe(true)
  })

  it('asks Chrome for the two hosts, then saves the cleaned-up URLs', async () => {
    await show(h(EndpointSettings, { settings: builtIn }))
    await type('Esplora URL', 'https://esplora.example.com/')
    await type('ord URL', ' https://ord.example.com ')
    await click(buttonNamed('Save'))
    await settle()

    expect(requestedOrigins).toEqual([
      ['https://esplora.example.com/*', 'https://ord.example.com/*'],
    ])
    expect(saves().map((request) => request.payload)).toEqual([
      { network: 'regtest', endpoints: custom },
    ])
  })

  it('lists what is wrong with servers it refused', async () => {
    saveResponse = {
      ok: true,
      result: { problems: [{ kind: 'wrong-network', expected: 'regtest', actual: 'mainnet' }] },
    }
    await show(h(EndpointSettings, { settings: builtIn }))
    await type('Esplora URL', custom.esploraUrl)
    await type('ord URL', custom.ordUrl)
    await click(buttonNamed('Save'))
    await settle()

    expect(screen().textContent).toContain("Saffron can't use these servers:")
    expect(screen().textContent).toContain('ord is on another network (mainnet)')
  })

  it('warns in the popup that Chrome closes it to ask, and not once it has allowed the hosts', async () => {
    await show(h(EndpointSettings, { settings: builtIn }))
    await type('Esplora URL', custom.esploraUrl)
    await type('ord URL', custom.ordUrl)
    await settle()

    expect(screen().textContent).toContain(popupClosesMessage)

    grantedOrigins = new Set(['https://esplora.example.com/*', 'https://ord.example.com/*'])
    await show(null)
    await show(h(EndpointSettings, { settings: builtIn }))
    await settle()

    expect(fieldValues()).toEqual([custom.esploraUrl, custom.ordUrl])
    expect(screen().textContent).not.toContain(popupClosesMessage)
  })

  it("doesn't warn in the side panel, which stays open while Chrome asks", async () => {
    surface.value = 'side-panel'
    await show(h(EndpointSettings, { settings: builtIn }))
    await type('Esplora URL', custom.esploraUrl)
    await type('ord URL', custom.ordUrl)
    await settle()

    expect(screen().textContent).not.toContain(popupClosesMessage)
  })

  it('keeps typed servers as a draft until they are saved', async () => {
    await show(h(EndpointSettings, { settings: builtIn }))
    await type('Esplora URL', custom.esploraUrl)

    expect(serverDraft.value).toEqual({
      network: 'regtest',
      esploraUrl: custom.esploraUrl,
      ordUrl: defaultEndpoints.regtest.ordUrl,
    })

    await type('Esplora URL', defaultEndpoints.regtest.esploraUrl)

    expect(serverDraft.value).toBeNull()

    await type('Esplora URL', custom.esploraUrl)
    await type('ord URL', custom.ordUrl)
    await click(buttonNamed('Save'))
    await settle()

    expect(serverDraft.value).toBeNull()
  })

  it('opens on the servers typed before the popup closed, for the same network only', async () => {
    serverDraft.value = { network: 'regtest', ...custom }
    await show(h(EndpointSettings, { settings: builtIn }))

    expect(fieldValues()).toEqual([custom.esploraUrl, custom.ordUrl])
    expect(buttonNamed('Save')?.hasAttribute('disabled')).toBe(false)

    await show(null)
    serverDraft.value = { network: 'mainnet', ...custom }
    await show(h(EndpointSettings, { settings: builtIn }))

    expect(fieldValues()).toEqual([
      defaultEndpoints.regtest.esploraUrl,
      defaultEndpoints.regtest.ordUrl,
    ])
  })

  it('goes back to the built-in servers without asking Chrome for anything', async () => {
    await show(h(EndpointSettings, { settings: { ...builtIn, endpoints: { regtest: custom } } }))

    expect([...screen().querySelectorAll('input')].map((field) => field.value)).toEqual([
      custom.esploraUrl,
      custom.ordUrl,
    ])

    await click(buttonNamed('Use built-in servers'))
    await settle()

    expect(requestedOrigins).toEqual([])
    expect(saves().map((request) => request.payload)).toEqual([
      { network: 'regtest', endpoints: null },
    ])
  })
})
