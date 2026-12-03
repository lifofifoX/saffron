import type {
  ProviderEventName,
  SaffronProvider,
  WbipEventName,
  WbipMethod,
  WbipProvider,
} from '@saffron/provider'
import { dappMethods, dappRequests } from './dapp-methods'
import { accept, buy, list, type OfferedCoin, offer, prepareBumps } from './marketplace'

// Each flow's arguments, as the page starts with them.
const marketplaceFlows: Record<string, unknown[]> = {
  prepareBumps: [1_000],
  list: ['', 50_000],
  buy: ['', 1_000],
  offer: [{ output: '', value: 10_000, address: '' }, 40_000, '', 1_000],
  accept: [''],
}

function runFlow(flow: string, values: unknown[]): Promise<unknown> {
  const saffron = provider()
  const [first, second, third, fourth] = values

  switch (flow) {
    case 'prepareBumps':
      return prepareBumps(saffron, first as number)
    case 'list':
      return list(saffron, first as string, second as number)
    case 'buy':
      return buy(saffron, first as string, second as number)
    case 'offer':
      return offer(
        saffron,
        first as OfferedCoin,
        second as number,
        third as string,
        fourth as number,
      )
    default:
      return accept(saffron, first as string)
  }
}

type Outcome = { result: unknown } | { error: { code: unknown; message: unknown } }

const eventNames: ProviderEventName[] = [
  'accountsChanged',
  'networkChanged',
  'chainChanged',
  'disconnect',
]

const wbipEventNames: WbipEventName[] = ['accountChange', 'networkChange', 'disconnect']

declare global {
  interface Window {
    saffron?: SaffronProvider
    btc_providers?: WbipProvider[]
    wbip_providers?: WbipProvider[]
  }
}

function provider(): SaffronProvider {
  if (!window.saffron) throw new Error('window.saffron is missing')

  return window.saffron
}

function element<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  properties: Partial<HTMLElementTagNameMap[Tag]> & { testId?: string } = {},
): HTMLElementTagNameMap[Tag] {
  const { testId, ...rest } = properties
  const created = Object.assign(document.createElement(tag), rest)

  if (testId) created.dataset.testid = testId

  return created
}

function show(output: HTMLOutputElement, outcome: Outcome): void {
  output.value = JSON.stringify(outcome)
}

async function outcomeOf(run: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { result: (await run()) ?? null }
  } catch (error) {
    const { code, message } = error as { code?: unknown; message?: unknown }

    return { error: { code: code ?? null, message: message ?? String(error) } }
  }
}

function methodRow(
  method: string,
  run: (values: unknown[]) => Promise<unknown>,
  values: unknown[],
) {
  const row = element('div', { className: 'flex flex-col gap-1', testId: `method-${method}` })
  const label = element('label', { className: 'flex flex-col gap-1', textContent: 'Arguments' })
  const argumentsField = element('textarea', {
    className: 'rounded border border-stone-300 bg-white p-2',
    rows: 1,
    value: JSON.stringify(values),
  })
  const button = element('button', {
    className: 'self-start rounded bg-stone-900 px-3 py-1 text-white',
    type: 'button',
    textContent: method,
  })
  const output = element('output', {
    className: 'whitespace-pre-wrap break-all',
    testId: `result-${method}`,
  })

  button.addEventListener('click', async () => {
    output.value = ''
    show(output, await outcomeOf(() => run(JSON.parse(argumentsField.value) as unknown[])))
  })
  label.append(argumentsField)
  row.append(button, label, output)

  return row
}

// The WBIP004 entries, without their icons.
async function registries(): Promise<unknown> {
  const entries = (list: WbipProvider[] | undefined) =>
    list?.map(({ icon, ...entry }) => ({ ...entry, icon: icon.slice(0, 22) })) ?? null

  return {
    btc_providers: entries(window.btc_providers),
    wbip_providers: entries(window.wbip_providers),
  }
}

// Posts straight to Saffron's bridge, as a page could, for methods window.saffron doesn't have.
function rawRequest(values: unknown[]): Promise<unknown> {
  const [method, params] = values
  const id = crypto.randomUUID()

  return new Promise((resolve, reject) => {
    window.addEventListener('message', function answered(event) {
      if (event.source !== window || event.data?.target !== 'saffron-page') return
      if (event.data.id !== id) return

      window.removeEventListener('message', answered)

      if (event.data.ok) resolve(event.data.result)
      else reject(event.data.error)
    })
    window.postMessage({ target: 'saffron-bridge', id, method, params }, window.location.origin)
  })
}

function listen(): void {
  const log = document.querySelector<HTMLOutputElement>('[data-testid="events"]')

  if (!log) return

  const seen: { event: ProviderEventName | 'wbip'; values: unknown[] }[] = []
  const record = (event: ProviderEventName | 'wbip', values: unknown[]) => {
    seen.push({ event, values })
    log.value = seen.map((entry) => JSON.stringify(entry)).join('\n')
  }

  for (const event of eventNames) {
    provider().on(event, (...values: unknown[]) => record(event, values))
  }

  // WBIP's events come after the common event they follow, logged as wbip.
  for (const event of wbipEventNames) {
    provider().addListener(event, (payload) => record('wbip', [payload]))
  }
}

function start(): void {
  const methods = document.getElementById('methods')

  if (!methods) return

  const wallet = provider() as unknown as Record<string, (...values: unknown[]) => Promise<unknown>>

  for (const [method, values] of Object.entries(dappMethods)) {
    const call = wallet[method]

    if (!call) throw new Error(`window.saffron has no ${method}`)

    methods.append(methodRow(method, (given) => call(...given), values))
  }

  methods.append(methodRow('bridge', rawRequest, ['getBalanceV3', {}]))
  methods.append(element('h2', { className: 'font-semibold', textContent: 'WBIP request' }))
  methods.append(methodRow('registries', registries, []))

  for (const [method, params] of Object.entries(dappRequests)) {
    methods.append(
      methodRow(
        `request.${method}`,
        ([given]) => provider().request(method as WbipMethod, given as never),
        [params],
      ),
    )
  }

  methods.append(element('h2', { className: 'font-semibold', textContent: 'Marketplace' }))

  for (const [flow, values] of Object.entries(marketplaceFlows)) {
    methods.append(methodRow(flow, (given) => runFlow(flow, given), values))
  }

  listen()
}

start()
