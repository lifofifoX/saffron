import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { handlers } from '../src/background/handlers'
import { createRouter } from '../src/background/router'
import { appState } from '../src/background/services/app-state'
import { unlock } from '../src/background/services/session'
import {
  setInscriptionStalled,
  stalledInscriptionLimit,
} from '../src/background/services/stalled-inscriptions'
import {
  addPrivateKeyWallet,
  removeWallet,
  requireActiveWallet,
  selectWallet,
} from '../src/background/services/wallets'
import { loadWalletState, updateAccountState } from '../src/background/state/state-store'
import { messageVersion, type OperationResponse } from '../src/messaging/operations'
import { activeAccountState, restartBrowser, startWallet, vaultPassword } from './service-setup'

const hostile = inscriptionId(0)
const other = inscriptionId(1)

function inscriptionId(index: number): string {
  return `${'a'.repeat(64)}i${index}`
}

async function marks(): Promise<string[]> {
  return (await appState()).stalledInscriptions
}

beforeEach(async () => {
  await startWallet()
})

describe('the marks of SVGs that drew too long', () => {
  it('are saved in the sealed wallet state, and handed to the popup', async () => {
    await setInscriptionStalled(hostile, true)

    expect((await activeAccountState()).stalledInscriptions).toEqual([hostile])
    expect(await marks()).toEqual([hostile])
    expect(JSON.stringify(await fakeBrowser.storage.local.get(null))).not.toContain(hostile)
    expect(JSON.stringify(await fakeBrowser.storage.session.get(null))).not.toContain(hostile)
  })

  it('are still there once Saffron unlocks after Chrome restarts', async () => {
    await setInscriptionStalled(hostile, true)
    await restartBrowser()

    expect(await marks()).toEqual([])

    await unlock(vaultPassword)

    expect(await marks()).toEqual([hostile])
  })

  it('keep only the newest, and a mark made again goes last', async () => {
    const { id } = await requireActiveWallet()
    const marked = Array.from({ length: stalledInscriptionLimit }, (_, index) =>
      inscriptionId(index),
    )
    const newest = inscriptionId(stalledInscriptionLimit)

    await updateAccountState(id, 'regtest', (accountState) => ({
      ...accountState,
      stalledInscriptions: marked,
    }))
    await setInscriptionStalled(newest, true)
    await setInscriptionStalled(inscriptionId(1), true)

    const kept = await marks()

    expect(kept).toHaveLength(stalledInscriptionLimit)
    expect(kept.slice(0, 2)).toEqual([inscriptionId(2), inscriptionId(3)])
    expect(kept.slice(-2)).toEqual([newest, inscriptionId(1)])
  })

  it('are cleared one at a time', async () => {
    await setInscriptionStalled(hostile, true)
    await setInscriptionStalled(other, true)
    await setInscriptionStalled(hostile, false)

    expect(await marks()).toEqual([other])
  })

  it('refuse what is not an inscription ID', async () => {
    for (const refused of ['not an inscription', `${'A'.repeat(64)}i0`, 'a'.repeat(64)]) {
      await expect(setInscriptionStalled(refused, true)).rejects.toThrow('Invalid inscription ID')
    }

    expect(await marks()).toEqual([])
  })

  it('belong to one wallet, and go with the wallet', async () => {
    const first = (await requireActiveWallet()).id

    await setInscriptionStalled(hostile, true)

    const second = await addPrivateKeyWallet({
      name: '',
      privateKey: '1'.padStart(64, '0'),
      scriptType: 'p2wpkh',
    })

    expect(await marks()).toEqual([])

    await setInscriptionStalled(other, true)
    await selectWallet(first)

    expect(await marks()).toEqual([hostile])

    await removeWallet(second.id)

    expect(JSON.stringify((await loadWalletState()).accountStates)).not.toContain(other)
  })

  it('are refused from a page left on another wallet', async () => {
    const router = createRouter(handlers, {
      extensionId: 'saffron',
      extensionOrigin: 'chrome-extension://saffron/',
      activeWalletId: async () => (await requireActiveWallet()).id,
    })
    const response = await new Promise<OperationResponse>((resolve) => {
      router(
        {
          version: messageVersion,
          operation: 'inscription.setStalled',
          payload: { inscriptionId: hostile, stalled: true },
          shownWalletId: 'another wallet',
        },
        { id: 'saffron', url: 'chrome-extension://saffron/popup.html' },
        resolve,
      )
    })

    expect(response).toMatchObject({ ok: false, code: 'wallet-changed' })
    expect(await marks()).toEqual([])
  })
})
