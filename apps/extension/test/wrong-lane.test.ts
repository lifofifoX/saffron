import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { OperationRequest } from '../src/messaging/operations'
import type { SnapshotUtxo } from '../src/shared/wallet-types'
import { InscriptionScreen } from '../src/ui/pages/popup/inscription-screen'
import { appState, resetSyncTracking } from '../src/ui/stores/app'
import { currentScreen, resetTo } from '../src/ui/stores/navigation'
import {
  buttonNamed,
  click,
  receiveAddresses,
  screen,
  serve,
  settle,
  show,
  snapshotInscription,
  snapshotUtxo,
  walletState,
} from './popup-render'

const addresses = receiveAddresses()
const inscription = snapshotInscription({ address: 'bcrt1qpayment', protected: false })
const paymentCoin = snapshotUtxo({
  outpoint: inscription.outpoint,
  role: 'receive',
  inscriptionCount: 1,
})

let requests: OperationRequest[]

async function showInscription(coin: SnapshotUtxo): Promise<void> {
  appState.value = walletState({
    utxos: [coin],
    inscriptions: [{ ...inscription, protected: coin.protectionReasons.length > 0 }],
  })
  await show(h(InscriptionScreen, { inscriptionId: inscription.id }))
}

describe('an inscription on a payment address', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    resetTo({ name: 'home' })
    requests = serve((request) => {
      if (request.operation === 'wallet.receiveAddresses') return { ok: true, result: addresses }
      if (request.operation === 'utxo.setLocked') return { ok: true, result: null }

      return 'hold'
    }).requests
  })

  afterEach(async () => {
    await show(null)
  })

  it('locks its coin in one tap', async () => {
    await showInscription(paymentCoin)

    expect(screen().textContent).toContain('sends could spend it')

    await click(buttonNamed('Lock coin'))
    await settle()

    expect(requests.find((request) => request.operation === 'utxo.setLocked')?.payload).toEqual({
      outpoint: paymentCoin.outpoint,
      locked: true,
    })
  })

  it('opens an inscription send to the ordinals address in one tap', async () => {
    await showInscription(paymentCoin)
    await click(buttonNamed('Move to protected address'))
    await settle()

    expect(currentScreen.value).toEqual({
      name: 'send-inscription',
      inscriptionId: inscription.id,
      preset: { recipient: addresses.ordinals, pathIndex: null },
    })
  })

  it('opens no send for a move the user left before the address came', async () => {
    fakeBrowser.reset()

    const { held } = serve(() => 'hold')

    await showInscription(paymentCoin)
    await click(buttonNamed('Move to protected address'))
    resetTo({ name: 'home' })
    held
      .find(({ request }) => request.operation === 'wallet.receiveAddresses')
      ?.respond({ ok: true, result: addresses })
    await settle()

    expect(currentScreen.value).toEqual({ name: 'home' })
  })

  it('still offers the move once its coin is locked', async () => {
    await showInscription({ ...paymentCoin, protectionReasons: ['user-locked'] })

    expect(buttonNamed('Lock coin')).toBeUndefined()
    expect(buttonNamed('Move to protected address')).toBeDefined()
  })

  it('offers neither on the ordinals address', async () => {
    await showInscription({
      ...paymentCoin,
      role: 'ordinals',
      protectionReasons: ['ordinals-address'],
    })

    expect(screen().querySelector('[aria-label="Payment address"]')).toBeNull()
  })
})
