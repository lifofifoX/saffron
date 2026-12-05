import { type ComponentChild, h } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { OperationRequest, OperationResponse } from '../src/messaging/operations'
import { SendInscriptionScreen } from '../src/ui/pages/popup/send/send-inscription-screen'
import { SendScreen } from '../src/ui/pages/popup/send/send-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { clearSendDrafts } from '../src/ui/stores/send-draft'
import {
  feeOptions,
  fieldLabelled,
  regtestRecipient,
  requestsFor,
  screen,
  serve,
  settle,
  show,
  snapshotInscription,
  submitEvent,
  typeInto,
  walletState,
} from './popup-render'

const inscription = snapshotInscription()

async function showForm(view: ComponentChild, readAhead: OperationResponse) {
  const { requests } = serve((request) => {
    if (request.operation === 'fees.estimate') return { ok: true, result: feeOptions }
    if (request.operation === 'send.readAhead') return readAhead
    if (request.operation === 'wallet.sync') return 'hold'

    return { ok: true, result: null }
  })

  await show(view)
  await settle()

  return requests
}

function readAheads(requests: OperationRequest[]): unknown[] {
  return requests
    .filter((request) => request.operation === 'send.readAhead')
    .map((request) => request.payload)
}

describe('reading ahead of Review', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    appState.value = walletState({ inscriptions: [inscription] })
  })

  afterEach(async () => {
    await show(null)
    clearSendDrafts()
  })

  it('asks for the bitcoin send as the form stands, once it can be reviewed and as it changes', async () => {
    const requests = await showForm(h(SendScreen, {}), { ok: true, result: null })

    await typeInto(fieldLabelled('Recipient'), regtestRecipient)
    await settle()

    expect(readAheads(requests)).toEqual([])

    await typeInto(fieldLabelled('Amount'), '0.0001')
    await settle()
    await typeInto(fieldLabelled('Amount'), '0.0002')
    await settle()

    const asked = {
      kind: 'bitcoin',
      recipient: regtestRecipient,
      feeRate: feeOptions.normal,
      pathIndex: null,
      coins: null,
    }

    expect(readAheads(requests)).toEqual([
      { ...asked, amount: '10000' },
      { ...asked, amount: '20000' },
    ])
  })

  it('asks once for a form that stands as it was while the wallet syncs', async () => {
    const requests = await showForm(h(SendScreen, {}), { ok: true, result: null })

    await typeInto(fieldLabelled('Recipient'), regtestRecipient)
    await typeInto(fieldLabelled('Amount'), '0.0001')
    await settle()
    await act(() => {
      appState.value = walletState({ inscriptions: [inscription], syncedAt: 2 })
    })
    await settle()

    expect(readAheads(requests)).toHaveLength(1)
  })

  it('asks for the inscription send once its recipient is an address', async () => {
    const requests = await showForm(
      h(SendInscriptionScreen, { inscriptionId: inscription.id, preset: null }),
      { ok: true, result: null },
    )

    expect(readAheads(requests)).toEqual([])

    await typeInto(fieldLabelled('Recipient'), regtestRecipient)
    await settle()

    expect(readAheads(requests)).toEqual([
      {
        kind: 'inscription',
        inscriptionId: inscription.id,
        recipient: regtestRecipient,
        feeRate: feeOptions.normal,
        pathIndex: null,
      },
    ])
  })

  it('shows nothing of one that failed, and Review still asks', async () => {
    const requests = await showForm(h(SendScreen, {}), { ok: false, error: 'Insufficient funds' })

    await typeInto(fieldLabelled('Recipient'), regtestRecipient)
    await typeInto(fieldLabelled('Amount'), '0.0001')
    await settle()

    expect(readAheads(requests)).toHaveLength(1)
    expect(screen().querySelector('[role="alert"]')).toBeNull()

    await act(() => {
      screen().querySelector('form')?.dispatchEvent(submitEvent())
    })
    await settle()

    expect(requestsFor(requests, 'send.prepareBitcoin')).toBe(1)
  })
})
