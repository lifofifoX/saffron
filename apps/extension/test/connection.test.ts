import { h } from 'preact'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { ChainHealthResult } from '../src/messaging/operations'
import type { AppState } from '../src/shared/wallet-types'
import { ConnectionCard } from '../src/ui/pages/popup/connection-card'
import { appState } from '../src/ui/stores/app'
import { connection, refreshConnection } from '../src/ui/stores/connection'
import { type HeldRequest, screen, serve, settle, show, walletState } from './popup-render'

const health: ChainHealthResult = {
  network: 'regtest',
  esploraHeight: 812,
  ordHeight: 810,
  problems: [{ kind: 'ord-behind', blocksBehind: 2 }],
}

let held: HeldRequest[]

function withServers(esploraUrl: string): AppState {
  const state = walletState()

  return {
    ...state,
    settings: {
      ...state.settings,
      endpoints: { regtest: { esploraUrl, ordUrl: 'http://127.0.0.1:8080' } },
    },
  }
}

async function checkAgain(): Promise<void> {
  refreshConnection()
  await settle()
}

describe('the chain connection card', () => {
  beforeEach(async () => {
    fakeBrowser.reset()
    appState.value = walletState()
    serve(() => ({ ok: true, result: health }))
    await refreshConnection()
    fakeBrowser.reset()
    held = serve(() => 'hold').held
  })

  afterEach(async () => {
    await show(null)
    connection.value = { status: 'checking', previous: null }
  })

  it('keeps the last heights while it checks the same servers again', async () => {
    await show(h(ConnectionCard, {}))
    await checkAgain()

    expect(held).toHaveLength(1)
    expect(screen().textContent).toContain('812')
    expect(screen().textContent).toContain('ord is 2 blocks behind Esplora')
  })

  it.each([
    ['other servers', () => withServers('http://127.0.0.1:3003')],
    [
      'another network',
      (): AppState => ({
        ...walletState(),
        settings: { ...walletState().settings, network: 'mainnet' },
      }),
    ],
  ])('drops the last heights and problems while it checks %s', async (_name, next) => {
    appState.value = next()
    await show(h(ConnectionCard, {}))
    await checkAgain()

    expect(held).toHaveLength(1)
    expect(screen().textContent).not.toContain('812')
    expect(screen().textContent).not.toContain('behind')
  })
})
