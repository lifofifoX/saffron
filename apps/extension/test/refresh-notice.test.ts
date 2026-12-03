import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { RefreshNotice } from '../src/shared/wallet-types'
import { HomeScreen } from '../src/ui/pages/popup/home/home-screen'
import {
  othersRefreshMessage,
  portalRefreshMessage,
} from '../src/ui/pages/popup/home/refresh-notice'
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

const opening: RefreshNotice = {
  value: '30000000',
  coinCount: 2,
  keptCount: 1,
  soonest: { kind: 'blocks', blocks: 9 },
  pathIndex: 0,
  holdsRefreshKey: true,
}
const addresses = receiveAddresses()

describe('coins another spend path can soon move', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    resetSyncTracking()
    resetTo({ name: 'home' })
    serve((request) => {
      if (request.operation === 'wallet.receiveAddresses') return { ok: true, result: addresses }

      return 'hold'
    })
  })

  afterEach(async () => {
    await show(null)
  })

  it('warns on Home, and Refresh opens the refresh along the path Home found', async () => {
    appState.value = walletState({
      refresh: opening,
      utxos: [snapshotUtxo({ opensIn: { kind: 'blocks', blocks: 9 }, openingDue: true })],
    })
    await show(h(HomeScreen, {}))

    expect(screen().textContent).toContain(
      '0.3 BTC in 2 coins can move along another spend path at block 109 (in 9 blocks).',
    )
    expect(screen().textContent).toContain('about 90 minutes')
    expect(screen().textContent).toContain('One is kept out of bitcoin sends')

    await click(buttonNamed('Coins'))

    expect(screen().querySelector('[aria-label="Coins"]')?.textContent).toContain(
      'Another spend path can move this coin at block 109 (in 9 blocks).',
    )

    await click(buttonNamed('Refresh'))
    await settle()

    expect(currentScreen.value).toEqual({ name: 'refresh', pathIndex: 0 })
  })

  it('offers no Refresh when Send keeps every coin that opens soon', async () => {
    appState.value = walletState({ refresh: { ...opening, keptCount: 2 } })
    await show(h(HomeScreen, {}))

    expect(screen().textContent).toContain('They are kept out of bitcoin sends')
    expect(buttonNamed('Refresh')).toBeUndefined()
  })

  it('points to the portal when the seed cannot refresh alone', async () => {
    appState.value = walletState({ refresh: { ...opening, keptCount: 0, pathIndex: null } })
    await show(h(HomeScreen, {}))

    expect(screen().textContent).toContain(portalRefreshMessage)
    expect(buttonNamed('Refresh')).toBeUndefined()
  })

  it('says other cosigners refresh when the seed signs on no refresh path', async () => {
    appState.value = walletState({
      refresh: { ...opening, keptCount: 0, pathIndex: null, holdsRefreshKey: false },
    })
    await show(h(HomeScreen, {}))

    expect(screen().textContent).toContain(othersRefreshMessage)
  })

  it("refreshes an inscription's coin by sending it to the ordinals address", async () => {
    const inscription = snapshotInscription()

    appState.value = walletState({
      refresh: opening,
      utxos: [
        snapshotUtxo({
          outpoint: inscription.outpoint,
          opensIn: { kind: 'blocks', blocks: 0 },
          openingDue: true,
        }),
      ],
      inscriptions: [inscription],
    })
    await show(h(InscriptionScreen, { inscriptionId: inscription.id }))

    expect(screen().textContent).toContain('Another spend path can already move this coin.')

    await click(buttonNamed('Refresh'))
    await settle()

    expect(currentScreen.value).toEqual({
      name: 'send-inscription',
      inscriptionId: inscription.id,
      preset: { recipient: 'bcrt1pordinals', pathIndex: 0 },
    })
  })
})
