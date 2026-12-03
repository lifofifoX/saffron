import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { ordUnreachableMessage } from '../src/background/services/sync'
import type { OperationResponse } from '../src/messaging/operations'
import { HomeScreen } from '../src/ui/pages/popup/home/home-screen'
import { InscriptionScreen } from '../src/ui/pages/popup/inscription-screen'
import { appState, resetSyncTracking, syncWallet } from '../src/ui/stores/app'
import {
  buttonNamed,
  click,
  type HeldRequest,
  screen,
  serve,
  settle,
  show,
  snapshotInscription,
  walletSnapshot,
  walletState,
} from './popup-render'

const ordDown: OperationResponse = { ok: false, error: ordUnreachableMessage }

const inscription = snapshotInscription()

let held: HeldRequest[]

beforeEach(() => {
  fakeBrowser.reset()
  resetSyncTracking()
  appState.value = walletState({ inscriptions: [inscription] })
  held = serve((request) =>
    request.operation === 'wallet.sync' ? 'hold' : { ok: true, result: null },
  ).held
})

afterEach(async () => {
  await show(null)
})

async function answerSync(response: OperationResponse): Promise<void> {
  held.shift()?.respond(response)
  await settle()
}

describe('a failed sync', () => {
  it('replaces the balance and wallet contents on Home until Try again succeeds', async () => {
    await show(h(HomeScreen, {}))
    await settle()
    await answerSync(ordDown)

    expect(screen().querySelector('[role="alert"]')?.textContent).toContain(ordUnreachableMessage)
    expect(screen().querySelector('[aria-label="Balance"]')).toBeNull()
    expect(screen().querySelector('[aria-label="Wallet contents"]')).toBeNull()

    await click(buttonNamed('Try again'))

    expect(buttonNamed('Try again')?.hasAttribute('disabled')).toBe(true)

    await answerSync({ ok: true, result: walletSnapshot({ syncedAt: 2 }) })

    expect(screen().textContent).not.toContain(ordUnreachableMessage)
    expect(screen().querySelector('[aria-label="Balance"]')).not.toBeNull()
  })

  it('shows on an inscription instead of its details', async () => {
    const sync = syncWallet()

    await answerSync(ordDown)
    await sync
    await show(h(InscriptionScreen, { inscriptionId: inscription.id }))

    expect(screen().textContent).toContain(ordUnreachableMessage)
    expect(screen().textContent).not.toContain('Send inscription')
  })
})
