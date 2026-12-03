import { feeRateRange } from '@saffron/core'
import { type ComponentChild, h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { ordUnreachableMessage } from '../src/background/services/sync'
import type { OperationRequest, OperationResponse } from '../src/messaging/operations'
import { inscriptionGoneMessage } from '../src/shared/missing-inscription'
import { portalChangedMessage } from '../src/shared/portal-sharing'
import {
  customFeeHandoffMessage,
  localRatesNote,
  maximumHandoffMessage,
  noSignablePathMessage,
  noSoloPathMessage,
  pickedCoinsHandoffMessage,
  portalRateMessage,
} from '../src/shared/spend-path'
import type {
  AppState,
  CosignedPath,
  PortalDestination,
  SpendChoices,
  SpendOption,
} from '../src/shared/wallet-types'
import { RefreshScreen } from '../src/ui/pages/popup/send/refresh-screen'
import { SendInscriptionScreen } from '../src/ui/pages/popup/send/send-inscription-screen'
import { SendScreen } from '../src/ui/pages/popup/send/send-screen'
import { appState, resetSyncTracking, syncWallet } from '../src/ui/stores/app'
import { estimateFees } from '../src/ui/stores/fee-estimates'
import { bitcoinDraftKey, clearSendDrafts, updateDraft } from '../src/ui/stores/send-draft'
import {
  buttonNamed,
  click,
  feeOptions,
  fieldLabelled,
  inputEvent,
  nameRecipient,
  regtestRecipient,
  screen,
  serve,
  settle,
  show,
  snapshotInscription,
  snapshotUtxo,
  submitEvent,
  typeInto,
  walletSnapshot,
  walletState,
} from './popup-render'

const sentInscription = snapshotInscription()
const fees: OperationResponse = { ok: true, result: feeOptions }

// Drafts outlive their screen while it is on the stack, so each test starts without one.
afterEach(clearSendDrafts)

async function fillIn(view: ComponentChild, refusal: OperationResponse | 'hold') {
  const { held } = serve((request) => {
    if (request.operation === 'fees.estimate') return fees
    if (request.operation.startsWith('send.prepare')) return refusal
    if (request.operation === 'wallet.sync') return 'hold'

    return { ok: true, result: null }
  })

  await showForm(view)

  const amount = fieldLabelled('Amount')

  if (amount) await typeInto(amount, '0.0001')

  return held
}

async function showForm(view: ComponentChild) {
  await show(view)
  await settle()
  await nameRecipient()
  await settle()
}

async function reviewRefused(view: ComponentChild, refusal: OperationResponse | 'hold') {
  const held = await fillIn(view, refusal)

  await act(() => {
    screen().querySelector('form')?.dispatchEvent(submitEvent())
  })
  await settle()

  return held
}

function reviewButton(): Element | null {
  return screen().querySelector('button[type="submit"]')
}

function notices(): { role: string | null; text: string | null }[] {
  return [...screen().querySelectorAll('[role="status"], [role="alert"]')].map((notice) => ({
    role: notice.getAttribute('role'),
    text: notice.textContent,
  }))
}

describe.each([
  ['Send bitcoin', () => h(SendScreen, {})],
  [
    'Send inscription',
    () => h(SendInscriptionScreen, { inscriptionId: sentInscription.id, preset: null }),
  ],
])('%s', (_name, view) => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState({ inscriptions: [sentInscription] })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await show(null)
  })

  it('syncs when it opens', async () => {
    const held = await fillIn(view(), { ok: false, error: 'unexpected' })

    expect(held.map(({ request }) => request.operation)).toEqual(['wallet.sync'])
  })

  it('shows why a review was refused', async () => {
    await reviewRefused(view(), { ok: false, error: 'Insufficient funds' })

    expect(notices()).toEqual([{ role: 'alert', text: 'Insufficient funds' }])
  })

  it('keeps the recipient and contact chooser fixed until Review is ready', async () => {
    appState.value = {
      ...walletState({ inscriptions: [sentInscription] }),
      addressBook: [
        {
          id: 'mira',
          name: 'Mira',
          bitcoinAddress: regtestRecipient,
          ordinalsAddress: null,
          createdAt: 1,
        },
      ],
    }
    const held = await reviewRefused(view(), 'hold')
    const pending = held.find(({ request }) => request.operation.startsWith('send.prepare'))
    if (!pending) throw new Error('Expected a pending review')
    expect(buttonNamed('Choose contact')?.hasAttribute('disabled')).toBe(true)
    expect(fieldLabelled('Recipient address')?.disabled).toBe(true)
    await act(() => pending.respond({ ok: false, error: 'Review refused' }))
    await settle()
    expect(buttonNamed('Choose contact')?.hasAttribute('disabled')).toBe(false)
    expect(fieldLabelled('Recipient address')?.disabled).toBe(false)
  })

  it('estimates fees again once a sync succeeds', async () => {
    let estimates: OperationResponse = { ok: false, error: 'Esplora is down' }

    serve((request) => {
      if (request.operation === 'fees.estimate') return estimates
      if (request.operation === 'wallet.sync') return 'hold'

      return { ok: true, result: null }
    })
    await showForm(view())

    expect(screen().textContent).toContain("Couldn't estimate fees")

    estimates = fees
    await act(() => {
      appState.value = walletState({ syncedAt: 2, inscriptions: [sentInscription] })
    })
    await settle()

    expect(screen().textContent).not.toContain("Couldn't estimate fees")
    expect(screen().textContent).toContain('2 sat/vB')
  })

  it('shows rates read in the last minute from the same server while fresh ones load', async () => {
    serve(() => fees)
    await estimateFees()
    fakeBrowser.reset()
    serve(() => 'hold')
    await showForm(view())

    expect(screen().textContent).toContain('2 sat/vB')

    await show(null)
    appState.value = {
      ...walletState({ inscriptions: [sentInscription] }),
      settings: {
        ...walletState().settings,
        endpoints: {
          regtest: { esploraUrl: 'http://127.0.0.1:3003', ordUrl: 'http://127.0.0.1:8080' },
        },
      },
    }
    await showForm(view())

    expect(screen().textContent).not.toContain('2 sat/vB')

    await show(null)
    appState.value = walletState({ inscriptions: [sentInscription] })
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000)
    await showForm(view())

    expect(screen().textContent).not.toContain('2 sat/vB')
  })

  it('edits Custom in the fourth fee slot, validates it and commits with Enter', async () => {
    await fillIn(view(), { ok: false, error: 'unexpected' })

    const custom = [...screen().querySelectorAll('button[aria-pressed]')].find((button) =>
      button.textContent?.startsWith('Custom'),
    )

    await click(custom)

    const rate = screen().querySelector<HTMLInputElement>('input[aria-label^="Custom fee rate"]')

    expect(rate?.value).toBe('2')
    expect(rate?.closest('fieldset')?.querySelectorAll('button')).toHaveLength(3)

    for (const [value, valid] of [
      ['0', false],
      ['2.5', true],
    ] as const) {
      if (!rate) throw new Error('No custom fee rate field')

      rate.value = value
      await act(() => {
        rate.dispatchEvent(inputEvent())
      })

      expect(screen().textContent?.includes(feeRateRange)).toBe(!valid)
      expect(reviewButton()?.hasAttribute('disabled')).toBe(!valid)
    }

    await act(() => {
      rate?.dispatchEvent(Object.assign(new window.Event('keydown'), { key: 'Enter' }))
    })
    expect(screen().querySelector('input[aria-label^="Custom fee rate"]')).toBeNull()
    expect(buttonNamed('Custom2.5 sat/vB')?.getAttribute('aria-pressed')).toBe('true')
  })

  it('restores the previous fee on Escape and remembers a custom rate saved on blur', async () => {
    await fillIn(view(), { ok: false, error: 'unexpected' })

    await click(buttonNamed('Fast3 sat/vB'))
    await click(buttonNamed('Custom'))
    const field = () =>
      screen().querySelector<HTMLInputElement>('input[aria-label^="Custom fee rate"]')
    expect(field()?.value).toBe('3')
    await typeInto(field() ?? undefined, '4')
    await act(() => {
      field()?.dispatchEvent(new window.Event('blur'))
    })
    await click(buttonNamed('Normal2 sat/vB'))
    await click(buttonNamed('Custom4 sat/vB'))
    expect(field()?.value).toBe('4')
    await typeInto(field() ?? undefined, '99')
    await act(() => {
      field()?.dispatchEvent(Object.assign(new window.Event('keydown'), { key: 'Escape' }))
    })

    expect(buttonNamed('Normal2 sat/vB')?.getAttribute('aria-pressed')).toBe('true')
    expect(buttonNamed('Custom4 sat/vB')?.getAttribute('aria-pressed')).toBe('false')
  })

  it('shows the sync error instead of the form until a sync succeeds', async () => {
    const held = await fillIn(view(), { ok: false, error: 'unexpected' })

    expect(reviewButton()?.hasAttribute('disabled')).toBe(false)

    const failing = syncWallet()

    held.shift()?.respond({ ok: false, error: ordUnreachableMessage })
    await failing
    await settle()

    expect(screen().textContent).toContain(ordUnreachableMessage)
    expect(screen().querySelector('form')).toBeNull()

    await click(buttonNamed('Try again'))
    held.shift()?.respond({
      ok: true,
      result: walletSnapshot({ syncedAt: 2, inscriptions: [sentInscription] }),
    })
    await settle()

    expect(screen().textContent).not.toContain(ordUnreachableMessage)
    expect(reviewButton()?.hasAttribute('disabled')).toBe(false)
  })
})

describe('the inscription being sent', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState()
  })

  afterEach(async () => {
    await show(null)
  })

  it('names the selected inscription, shows its postage and warns when the coin carries others', async () => {
    const inscription = snapshotInscription({ id: `${'a'.repeat(64)}i0`, number: null })
    const coin = snapshotUtxo({ outpoint: inscription.outpoint, inscriptionCount: 24 })
    appState.value = walletState({ inscriptions: [inscription], utxos: [coin] })

    await fillIn(h(SendInscriptionScreen, { inscriptionId: inscription.id, preset: null }), {
      ok: false,
      error: 'unexpected',
    })

    expect(screen().textContent).toContain('aaaaaaaa…')
    expect(screen().textContent).toContain('10,000 SATS')
    expect(screen().textContent).toContain('All 24 inscriptions on this coin go to the recipient.')

    await act(() => {
      appState.value = walletState({
        inscriptions: [{ ...inscription, number: 814209 }],
        utxos: [{ ...coin, inscriptionCount: 1 }],
      })
    })

    expect(screen().textContent).toContain('#814209')
    expect(screen().textContent).not.toContain('on this coin go to the recipient')
  })

  it('says it is gone and keeps Review off until the inscription is back', async () => {
    await fillIn(h(SendInscriptionScreen, { inscriptionId: sentInscription.id, preset: null }), {
      ok: false,
      error: 'unexpected',
    })

    expect(notices()).toEqual([{ role: 'status', text: inscriptionGoneMessage }])
    expect(reviewButton()?.hasAttribute('disabled')).toBe(true)

    await act(() => {
      appState.value = walletState({ inscriptions: [sentInscription] })
    })

    expect(screen().textContent).not.toContain(inscriptionGoneMessage)
    expect(reviewButton()?.hasAttribute('disabled')).toBe(false)
  })
})

describe('Send from a miniscript wallet', () => {
  const now: SpendOption = {
    pathIndex: 0,
    signatureCount: 1,
    older: null,
    after: null,
    hashes: [],
    inputSize: 58,
    ready: '0',
    waiting: '0',
  }
  const later: SpendOption = {
    ...now,
    pathIndex: 1,
    older: 144,
    inputSize: 69,
    ready: '30000000',
    waiting: '10000000',
  }
  const atPortal: PortalDestination = { origin: 'https://portal.example', shared: true }

  function miniscriptState(): AppState {
    const state = walletState()

    return {
      ...state,
      wallets: state.wallets.map((wallet) => ({
        ...wallet,
        kind: 'miniscript',
        parentWalletId: 'seed',
      })),
    }
  }

  async function open(
    options: SpendOption[],
    view: ComponentChild = h(SendScreen, {}),
    cosigned: CosignedPath[] = [],
  ): Promise<OperationRequest[]> {
    const requests: OperationRequest[] = []

    // As the service answers: a screen that lists no path with cosigners is handed none.
    function choices({ payload }: OperationRequest): SpendChoices {
      const { listsCosigned } = payload as { listsCosigned: boolean }

      return { options, cosigned: listsCosigned ? cosigned : [], cosigns: cosigned.length > 0 }
    }

    serve((request) => {
      requests.push(request)

      if (request.operation === 'fees.estimate') return fees
      if (request.operation === 'send.spendOptions') return { ok: true, result: choices(request) }
      if (request.operation === 'wallet.sync') return 'hold'
      if (request.operation === 'wallet.openInPortal') return { ok: true, result: null }

      return { ok: false, error: 'Insufficient funds' }
    })
    await showForm(view)

    return requests
  }

  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = miniscriptState()
  })

  afterEach(async () => {
    await show(null)
  })

  it('picks a path without a timelock, and sends the one chosen', async () => {
    const requests = await open([later, now])
    const choices = [...(screen().querySelector('fieldset')?.querySelectorAll('button') ?? [])]

    expect(choices.map((choice) => choice.textContent)).toEqual([
      'Your key0.3After 144 blocks per coinready',
      'Your key0Any timeready',
    ])
    expect(choices.map((choice) => choice.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
    expect(screen().textContent).toContain('Available: 0 BTC')

    await click(choices[0])

    expect(screen().textContent).toContain('Available: 0.3 BTC, 0.1 BTC waiting')

    await typeInto(fieldLabelled('Amount'), '0.0001')

    await act(() => {
      screen().querySelector('form')?.dispatchEvent(submitEvent())
    })
    await settle()

    expect(
      requests.find((request) => request.operation === 'send.prepareBitcoin')?.payload,
    ).toEqual({
      recipient: regtestRecipient,
      amount: '10000',
      feeRate: 2,
      pathIndex: 1,
      preimages: [],
      coins: null,
    })
  })

  it('shows only the chosen path’s available bitcoin while choosing coins', async () => {
    const balances = { total: '40000000', available: '40000000', protected: '0', pending: '0' }
    appState.value = { ...miniscriptState(), snapshot: walletSnapshot({ balances }) }
    await open([later])

    expect(screen().textContent).toContain('Available: 0.3 BTC, 0.1 BTC waiting')
    await click(buttonNamed('CoinsAutomatic'))
    expect(screen().querySelector('footer p')?.textContent).toBe('Available: 0.3 BTC')

    await act(() => {
      appState.value = {
        ...miniscriptState(),
        snapshot: walletSnapshot({ balances, syncedAt: 2 }),
      }
    })
    expect(screen().querySelector('footer')?.textContent).not.toContain('Available:')
  })

  it('asks for the secret of each hash lock on the chosen path', async () => {
    const secretPath: SpendOption = {
      ...now,
      pathIndex: 2,
      hashes: [{ kind: 'sha256', digest: `0123abcd${'0'.repeat(52)}89ef` }],
      ready: '30000000',
    }
    const requests = await open([now, secretPath])
    const choices = [...(screen().querySelector('fieldset')?.querySelectorAll('button') ?? [])]

    expect(choices[1]?.textContent).toContain('Your key, with a secret')
    expect(screen().textContent).not.toContain('Secret for')

    await click(choices[1])

    expect(screen().textContent).toContain('Secret for sha256(0123abcd…89ef)')
    expect(screen().textContent).toContain('Broadcasting the transaction reveals this secret')

    await typeInto(fieldLabelled('Amount'), '0.0001')

    expect(reviewButton()?.hasAttribute('disabled')).toBe(true)

    await typeInto(fieldLabelled('Secret for'), ` ${'07'.repeat(32)} `)

    expect(reviewButton()?.hasAttribute('disabled')).toBe(false)

    await act(() => {
      screen().querySelector('form')?.dispatchEvent(submitEvent())
    })
    await settle()

    expect(
      requests.find((request) => request.operation === 'send.prepareBitcoin')?.payload,
    ).toMatchObject({ pathIndex: 2, preimages: ['07'.repeat(32)] })
  })

  it('refreshes everything along the path Home names, and only that path', async () => {
    const requests = await open([now, later], h(RefreshScreen, { pathIndex: 1 }))
    const choices = [...(screen().querySelector('fieldset')?.querySelectorAll('button') ?? [])]

    expect(choices.map((choice) => choice.getAttribute('aria-pressed'))).toEqual(['true'])
    expect(screen().querySelectorAll('input')).toHaveLength(0)
    expect(screen().querySelector('[data-testid="refresh-amount"]')?.textContent).toContain(
      'Sends 0.3 BTC, everything this path can spend, back to this wallet',
    )

    await act(() => {
      screen().querySelector('form')?.dispatchEvent(submitEvent())
    })
    await settle()

    expect(
      requests.find((request) => request.operation === 'send.prepareRefresh')?.payload,
    ).toEqual({ feeRate: feeOptions.normal, pathIndex: 1 })
  })

  it('says when the seed signs none of the paths, and keeps Review off', async () => {
    await open([])

    expect(screen().textContent).toContain(noSignablePathMessage)
    expect(screen().textContent).not.toContain(noSoloPathMessage)
    expect(reviewButton()?.hasAttribute('disabled')).toBe(true)
  })

  const cosigned: CosignedPath = {
    pathIndex: 2,
    signatureCount: 1,
    cosignerSignatures: 2,
    cosigners: 'Bob and Carol',
    portal: atPortal,
    older: null,
    after: null,
    hashes: [],
    ready: '5000000',
    waiting: '0',
  }

  function pathsRequest(requests: OperationRequest[]): unknown {
    return requests.find((request) => request.operation === 'send.spendOptions')?.payload
  }

  function portalDraft(requests: OperationRequest[]): unknown {
    return requests.find((request) => request.operation === 'wallet.openInPortal')?.payload
  }

  async function submit() {
    await act(async () => {
      screen().querySelector('form')?.dispatchEvent(submitEvent())
    })
    await settle()
  }

  it('sends a seed that only cosigns to the portal, where a screen here needs it to spend alone', async () => {
    const requests = await open([], h(RefreshScreen, { pathIndex: 1 }), [cosigned])

    expect(screen().textContent).toContain(noSoloPathMessage)
    expect(screen().textContent).not.toContain(noSignablePathMessage)
    // The screen lists no path with cosigners, so it asks for none of them to be named.
    expect(pathsRequest(requests)).toEqual({ listsCosigned: false })
  })

  it('lets a cosigned path be picked and hands the draft off to the portal', async () => {
    const requests = await open([now], h(SendScreen, {}), [cosigned])
    const row = screen().querySelector('[data-testid="cosigned-path"]') as HTMLButtonElement | null

    expect(row?.textContent).toBe('Your key and 2 cosignersWith Bob and CarolAny timePortal')
    expect(row?.getAttribute('aria-pressed')).toBe('false')
    expect(pathsRequest(requests)).toEqual({ listsCosigned: true })

    await click(row ?? undefined)
    expect(row?.getAttribute('aria-pressed')).toBe('true')
    expect(screen().querySelector('[data-testid="cosigned-handoff-hint"]')?.textContent).toBe(
      "Cosigners will sign this proposal in the portal at portal.example. The portal gets this payment and which of the wallet's coins are locked in Saffron.",
    )

    const continueButton = buttonNamed('Continue in portal')

    expect(continueButton).toBeDefined()
    await submit()

    expect(portalDraft(requests)).toEqual({
      walletId: appState.value?.activeWalletId,
      draft: {
        kind: 'bitcoin',
        recipient: regtestRecipient,
        amount: '',
        sendMax: false,
        pathIndex: 2,
        fee: 'normal',
      },
      shown: atPortal,
    })
  })

  // Saffron hands a payment only to the portal Send showed. The default portal or the wallet's
  // invite link may have changed since, so a refusal reads the paths again, and the next press is
  // for the portal the member has now seen.
  it('names the portal again after Saffron refuses a handoff to another than it showed', async () => {
    const moved = { origin: 'https://other.example', shared: true }
    let portal = atPortal

    const requests: OperationRequest[] = []

    serve((request) => {
      requests.push(request)

      if (request.operation === 'fees.estimate') return fees
      if (request.operation === 'wallet.sync') return 'hold'
      if (request.operation === 'send.spendOptions')
        return {
          ok: true,
          result: { options: [], cosigned: [{ ...cosigned, portal }], cosigns: true },
        }

      return { ok: false, error: portalChangedMessage }
    })
    await showForm(h(SendScreen, {}))

    const hint = () => screen().querySelector('[data-testid="cosigned-handoff-hint"]')?.textContent

    expect(hint()).toContain('portal.example')

    portal = moved
    await submit()

    expect(screen().textContent).toContain(portalChangedMessage)
    expect(portalDraft(requests)).toMatchObject({ shown: atPortal })
    expect(hint()).toContain('other.example')

    await submit()

    const handoffs = requests.filter((request) => request.operation === 'wallet.openInPortal')

    expect(handoffs.at(-1)?.payload).toMatchObject({ shown: moved })
  })

  // No window asks before the default portal gets a wallet that isn't at a portal yet, so Send
  // says where the wallet goes and what the portal reads before the button is pressed.
  it('says which portal a wallet that is at none is shared with, and what it gets', async () => {
    const elsewhere = { origin: 'http://127.0.0.1:5174', shared: false }

    await open([], h(SendScreen, {}), [{ ...cosigned, portal: elsewhere }])

    const hint = screen().querySelector('[data-testid="cosigned-handoff-hint"]')

    expect(hint?.textContent).toBe(
      "This wallet isn't at a portal yet. Continue in portal shares it with 127.0.0.1:5174, where cosigners will sign this proposal. The portal gets the wallet's backup and reads its keys, policy and addresses. Saffron confirms your key there. The portal gets no key that signs. The portal gets this payment and which of the wallet's coins are locked in Saffron.",
    )
    expect(hint?.querySelector('[role="status"]')).not.toBeNull()
    // A host has nowhere to wrap, so the line breaks it where it must: its end says whose it is.
    expect(hint?.classList.contains('wrap-anywhere')).toBe(true)
    // The button shares the wallet with no window between, so what it shares sits with it in the
    // footer, in view however many paths the form lists above.
    expect(hint?.closest('footer')).toBe(buttonNamed('Continue in portal')?.closest('footer'))
    expect(hint?.closest('footer')).not.toBeNull()
  })

  // A draft hands the portal a speed, and the portal prices it from its own server.
  it("says the rates are Saffron's estimates on a path the portal prices", async () => {
    await open([now], h(SendScreen, {}), [cosigned])

    const note = () => screen().querySelector('[data-testid="rates-note"]')?.textContent

    expect(note()).toBeUndefined()

    await click(screen().querySelector('[data-testid="cosigned-path"]') ?? undefined)

    expect(note()).toBe(localRatesNote)
    expect(localRatesNote).toBe(
      "These rates are Saffron's estimates. The portal works out the rate for the speed you choose.",
    )
  })

  // Two paths that each take the seed's key and one other read alike but for who the other is,
  // and each hands the portal a path of its own.
  it('tells paths with the same count of cosigners apart by who they are', async () => {
    const withCarol = { ...cosigned, pathIndex: 3, cosigners: 'Carol' }

    await open([], h(SendScreen, {}), [{ ...cosigned, cosigners: 'Bob' }, withCarol])

    const rows = [...screen().querySelectorAll('[data-testid="cosigned-path"]')]

    expect(rows.map((row) => row.textContent)).toEqual([
      'Your key and 2 cosignersWith BobAny timePortal',
      'Your key and 2 cosignersWith CarolAny timePortal',
    ])

    // Names too long for the row wrap: cut short, two lists that differ only at the end would read
    // the same.
    const names = rows.map((row) => row.querySelector('[data-testid="cosigners"]'))

    expect(names.map((name) => name?.textContent)).toEqual(['With Bob', 'With Carol'])
    expect(names.map((name) => name?.classList.contains('truncate'))).toEqual([false, false])
  })

  // The portal asks for a path's secrets, and each row hands it a path of its own, so two paths
  // the same keys sign show the locks their secrets open.
  it('tells paths that differ only in their secrets apart by the locks those open', async () => {
    const first = { kind: 'sha256' as const, digest: `0123abcd${'00'.repeat(26)}89ef` }
    const second = { kind: 'sha256' as const, digest: `4567cdef${'00'.repeat(26)}01ab` }
    const withSecond = { ...cosigned, pathIndex: 3, hashes: [second] }

    await open([], h(SendScreen, {}), [{ ...cosigned, hashes: [first] }, withSecond, cosigned])

    const rows = [...screen().querySelectorAll('[data-testid="cosigned-path"]')]

    expect(
      rows.map((row) => row.querySelector('[data-testid="path-secrets"]')?.textContent),
    ).toEqual(['Secret for sha256(0123abcd…89ef)', 'Secret for sha256(4567cdef…01ab)', undefined])
  })

  // The portal prices the speed it is handed, so Send's own estimate failing stops nothing there,
  // and a custom rate, which the failed estimate points to elsewhere, is what the portal can't take.
  it("points to no custom rate when fees can't be estimated on a path with cosigners", async () => {
    serve((request) => {
      if (request.operation === 'fees.estimate') return { ok: false, error: 'Esplora is down' }
      if (request.operation === 'wallet.sync') return 'hold'
      if (request.operation !== 'send.spendOptions') return { ok: true, result: null }

      return { ok: true, result: { options: [later], cosigned: [cosigned], cosigns: true } }
    })
    await showForm(h(SendScreen, {}))

    expect(screen().textContent).toContain(
      "Couldn't estimate fees (Esplora is down). Choose Custom to set a fee rate.",
    )

    await click(screen().querySelector('[data-testid="cosigned-path"]') ?? undefined)

    expect(screen().textContent).toContain(
      `Couldn't estimate fees (Esplora is down). ${portalRateMessage}`,
    )
    expect(screen().textContent).not.toContain('Choose Custom')
    expect(buttonNamed('Continue in portal')?.hasAttribute('disabled')).toBe(false)
  })

  // Review along the seed's own path failed, and the member turned to the path with cosigners:
  // the error under the form is about what the button there does now.
  it('shows the error of the path chosen now, not of the one chosen before', async () => {
    serve((request) => {
      if (request.operation === 'fees.estimate') return fees
      if (request.operation === 'wallet.sync') return 'hold'
      if (request.operation === 'wallet.openInPortal') return { ok: false, error: 'Back up first' }
      if (request.operation !== 'send.spendOptions') return { ok: false, error: 'Too little' }

      return { ok: true, result: { options: [later], cosigned: [cosigned], cosigns: true } }
    })
    await showForm(h(SendScreen, {}))
    await typeInto(fieldLabelled('Amount'), '0.0001')
    await submit()

    expect(screen().textContent).toContain('Too little')

    await click(screen().querySelector('[data-testid="cosigned-path"]') ?? undefined)

    expect(screen().textContent).not.toContain('Too little')

    await submit()

    expect(screen().textContent).toContain('Back up first')
    expect(screen().textContent).not.toContain('Too little')

    await click(screen().querySelector('fieldset button') ?? undefined)

    expect(screen().textContent).toContain('Too little')
    expect(screen().textContent).not.toContain('Back up first')
  })

  it('shows what the chosen cosigned path can spend, not all the wallet holds', async () => {
    const balances = { total: '40000000', available: '40000000', protected: '0', pending: '0' }
    appState.value = { ...miniscriptState(), snapshot: walletSnapshot({ balances }) }

    await open([], h(SendScreen, {}), [
      { ...cosigned, older: 144, ready: '5000000', waiting: '35000000' },
    ])

    expect(screen().textContent).toContain('Available: 0.05 BTC, 0.35 BTC waiting')
    expect(screen().textContent).not.toContain('Available: 0.40 BTC')
  })

  it('keeps a portal warning across a sync while the selected path remains available', async () => {
    let readable = true
    let estimates = feeOptions

    serve((request) => {
      if (request.operation === 'fees.estimate') return { ok: true, result: estimates }
      if (request.operation === 'wallet.sync') return 'hold'
      if (request.operation === 'wallet.openInPortal') {
        return {
          ok: true,
          result: {
            kind: 'bitcoin',
            recipient: regtestRecipient,
            contactId: 'mira',
            check: { kind: 'contact', contactName: 'Mira', lane: 'ordinals' },
          },
        }
      }
      if (request.operation !== 'send.spendOptions') return { ok: true, result: null }

      return readable
        ? { ok: true, result: { options: [], cosigned: [{ ...cosigned }], cosigns: true } }
        : { ok: false, error: 'The server is unreachable' }
    })
    await showForm(h(SendScreen, {}))

    expect(screen().textContent).toContain('Available: 0.05 BTC')
    expect(buttonNamed('Continue in portal')).toBeDefined()

    await submit()
    expect(buttonNamed('I checked this address')).toBeDefined()
    estimates = { ...feeOptions, normal: feeOptions.normal + 1 }
    await act(() => {
      appState.value = { ...miniscriptState(), snapshot: walletSnapshot({ syncedAt: 2 }) }
    })
    await settle()
    expect(buttonNamed('I checked this address')).toBeDefined()

    readable = false
    await act(() => {
      appState.value = { ...miniscriptState(), snapshot: walletSnapshot({ syncedAt: 3 }) }
    })
    await settle()

    expect(screen().textContent).toContain('The server is unreachable')
    expect(screen().textContent).not.toContain('Available:')
    expect(buttonNamed('I checked this address')).toBeUndefined()
    expect(buttonNamed('Continue in portal')).toBeUndefined()
    expect(reviewButton()?.hasAttribute('disabled')).toBe(true)
  })

  // Each sync reads the paths, and the answers can land in either order.
  it('takes no paths from a read that a newer one replaced, when it answers last', async () => {
    const { held } = serve((request) => {
      if (request.operation === 'fees.estimate') return fees
      if (request.operation === 'wallet.sync') return 'hold'
      if (request.operation !== 'send.spendOptions') return { ok: true, result: null }

      return 'hold'
    })
    const reads = () => held.filter(({ request }) => request.operation === 'send.spendOptions')

    await showForm(h(SendScreen, {}))
    await act(() => {
      appState.value = { ...miniscriptState(), snapshot: walletSnapshot({ syncedAt: 2 }) }
    })
    await settle()
    expect(reads()).toHaveLength(2)

    await act(() => reads()[1]?.respond({ ok: false, error: 'The server is unreachable' }))
    await settle()
    await act(() =>
      reads()[0]?.respond({
        ok: true,
        result: { options: [], cosigned: [cosigned], cosigns: true },
      }),
    )
    await settle()

    expect(screen().textContent).toContain('The server is unreachable')
    expect(screen().textContent).not.toContain('Available:')
    expect(buttonNamed('Continue in portal')).toBeUndefined()
  })

  it('shows no Available while no path is chosen, since no path spends all the wallet holds', async () => {
    const balances = { total: '40000000', available: '40000000', protected: '0', pending: '0' }
    appState.value = { ...miniscriptState(), snapshot: walletSnapshot({ balances }) }

    await open([])

    expect(screen().textContent).not.toContain('Available:')
  })

  it('says the portal works out Max along a cosigned path, and hands Max over', async () => {
    const requests = await open([], h(SendScreen, {}), [cosigned])

    await click(buttonNamed('Max'))

    expect(screen().textContent).toContain(maximumHandoffMessage)
    expect(screen().textContent).not.toContain('Available:')

    await submit()

    expect(portalDraft(requests)).toMatchObject({ draft: { amount: '', sendMax: true } })
  })

  it('hands no draft to the portal while coins are picked, which the portal would not keep to', async () => {
    const coin = snapshotUtxo()
    appState.value = { ...miniscriptState(), snapshot: walletSnapshot({ utxos: [coin] }) }

    const requests = await open([now], h(SendScreen, {}), [cosigned])

    await act(() => {
      updateDraft(bitcoinDraftKey, {
        sendMax: true,
        coins: { outpoints: [coin.outpoint], confirmed: [], confirmedPending: [] },
      })
    })
    await click(screen().querySelector('[data-testid="cosigned-path"]') ?? undefined)

    expect(screen().textContent).toContain(pickedCoinsHandoffMessage)
    expect(buttonNamed('Coins1 coin selected')).toBeDefined()
    expect(buttonNamed('Continue in portal')?.hasAttribute('disabled')).toBe(true)

    await submit()

    expect(portalDraft(requests)).toBeUndefined()

    await act(() => updateDraft(bitcoinDraftKey, { coins: null }))

    expect(screen().textContent).not.toContain(pickedCoinsHandoffMessage)

    await submit()

    expect(portalDraft(requests)).toMatchObject({ draft: { sendMax: true, pathIndex: 2 } })
  })

  // The portal reads the chain later than Send did, and may find the inscription on another coin:
  // the draft names the coin whose postage and other inscriptions Send showed.
  it('hands the portal the inscription with the coin Send shows it on', async () => {
    appState.value = {
      ...miniscriptState(),
      snapshot: walletSnapshot({ inscriptions: [sentInscription] }),
    }

    const requests = await open(
      [now],
      h(SendInscriptionScreen, { inscriptionId: sentInscription.id, preset: null }),
      [cosigned],
    )

    await click(screen().querySelector('[data-testid="cosigned-path"]') ?? undefined)
    await submit()

    expect(portalDraft(requests)).toEqual({
      walletId: appState.value?.activeWalletId,
      draft: {
        kind: 'inscription',
        recipient: regtestRecipient,
        inscriptionId: sentInscription.id,
        outpoint: sentInscription.outpoint,
        pathIndex: 2,
        fee: 'normal',
      },
      shown: atPortal,
    })
  })

  it.each([
    ['bitcoin', () => h(SendScreen, {})],
    [
      'inscription',
      () => h(SendInscriptionScreen, { inscriptionId: sentInscription.id, preset: null }),
    ],
  ])(
    'hands no %s draft to the portal at a custom fee, which the portal has no place for',
    async (_kind, view) => {
      appState.value = {
        ...miniscriptState(),
        snapshot: walletSnapshot({ inscriptions: [sentInscription] }),
      }

      const requests = await open([now], view(), [cosigned])

      await click(screen().querySelector('[data-testid="cosigned-path"]') ?? undefined)
      await click(buttonNamed('Custom'))
      await typeInto(
        screen().querySelector<HTMLInputElement>('input[aria-label^="Custom fee rate"]') ??
          undefined,
        '7',
      )

      expect(screen().textContent).toContain(customFeeHandoffMessage)
      expect(buttonNamed('Continue in portal')?.hasAttribute('disabled')).toBe(true)

      await submit()

      expect(portalDraft(requests)).toBeUndefined()

      await click(buttonNamed('Fast3 sat/vB'))

      expect(screen().textContent).not.toContain(customFeeHandoffMessage)

      await submit()

      expect(portalDraft(requests)).toMatchObject({ draft: { pathIndex: 2, fee: 'fast' } })
    },
  )
})
