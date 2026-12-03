import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { sessionKeys } from '../src/shared/storage-keys'
import { appState } from '../src/ui/stores/app'
import { watchDrafts } from '../src/ui/stores/draft-lifetime'
import { currentScreen, goBack, navigate, resetTo, screenStack } from '../src/ui/stores/navigation'
import { restorePopupMemory, watchPopupMemory } from '../src/ui/stores/popup-memory'
import {
  bitcoinDraftKey,
  clearSendDrafts,
  sendDrafts,
  updateDraft,
} from '../src/ui/stores/send-draft'
import { serverDraft } from '../src/ui/stores/server-draft'
import { walletState } from './popup-render'

let stopWatching: () => void

function watch(): () => void {
  const stopDrafts = watchDrafts()
  const stopMemory = watchPopupMemory()

  return () => {
    stopMemory()
    stopDrafts()
  }
}

async function stored(): Promise<unknown> {
  await new Promise((resolve) => setTimeout(resolve, 0))

  return (await fakeBrowser.storage.session.get(sessionKeys.popupMemory))[sessionKeys.popupMemory]
}

const typedServers = {
  network: 'regtest' as const,
  esploraUrl: 'https://esplora.example.com',
  ordUrl: 'https://ord.example.com',
}

// The popup closing: its screens and drafts are gone until it opens again.
function closePopup(): void {
  stopWatching()
  resetTo({ name: 'home' })
  clearSendDrafts()
  serverDraft.value = null
}

describe('popup memory', () => {
  beforeEach(() => {
    fakeBrowser.reset()
    appState.value = walletState()
    resetTo({ name: 'home' })
    clearSendDrafts()
    serverDraft.value = null
    stopWatching = watch()
  })

  afterEach(() => {
    stopWatching()
  })

  it('opens again on the same screens and Send fields', async () => {
    navigate({ name: 'send' })
    updateDraft(bitcoinDraftKey, { recipient: 'bcrt1qrecipient', amount: '0.5' })
    await stored()
    closePopup()

    await restorePopupMemory()

    expect(screenStack.value.map((screen) => screen.name)).toEqual(['home', 'send'])
    expect(sendDrafts.value[bitcoinDraftKey]).toMatchObject({
      recipient: 'bcrt1qrecipient',
      amount: '0.5',
    })
  })

  it('forgets a draft once its screen is left, and keeps nothing without a send', async () => {
    navigate({ name: 'send' })
    updateDraft(bitcoinDraftKey, { recipient: 'bcrt1qrecipient' })
    await stored()
    goBack()
    navigate({ name: 'settings' })

    expect(sendDrafts.value).toEqual({})
    expect(await stored()).toBeUndefined()
  })

  it('restores pending coin edits separately from the inputs already applied to Send', async () => {
    const confirmed = { outpoints: ['kept:0'], confirmed: ['kept:0'], confirmedPending: [] }
    const editing = {
      outpoints: ['kept:0', 'waiting:1'],
      confirmed: ['kept:0'],
      confirmedPending: ['waiting:1'],
    }

    navigate({ name: 'send' })
    updateDraft(bitcoinDraftKey, { coins: confirmed, coinPicker: { picks: editing } })
    await stored()
    closePopup()
    await restorePopupMemory()

    expect(currentScreen.value.name).toBe('send')
    expect(sendDrafts.value[bitcoinDraftKey]).toMatchObject({
      coins: confirmed,
      coinPicker: { picks: editing },
    })
  })

  it('opens again on Settings with servers typed but not saved', async () => {
    navigate({ name: 'settings' })

    expect(await stored()).toBeUndefined()

    serverDraft.value = typedServers
    await stored()
    closePopup()

    await restorePopupMemory()

    expect(screenStack.value.map((screen) => screen.name)).toEqual(['home', 'settings'])
    expect(serverDraft.value).toEqual(typedServers)
  })

  it('forgets typed servers once Settings is left', async () => {
    navigate({ name: 'settings' })
    serverDraft.value = typedServers
    await stored()
    goBack()

    expect(serverDraft.value).toBeNull()
    expect(await stored()).toBeUndefined()
  })

  it('keeps nothing once the send is sent', async () => {
    navigate({ name: 'send' })
    await stored()
    navigate({ name: 'sent', txid: 'a'.repeat(64), title: 'Bitcoin sent' })

    expect(await stored()).toBeUndefined()
  })

  it('restores nothing for another wallet, and keeps no onboarding screen', async () => {
    navigate({ name: 'send' })
    await stored()
    closePopup()
    appState.value = { ...walletState(), activeWalletId: 'second' }

    await restorePopupMemory()

    expect(currentScreen.value).toEqual({ name: 'home' })

    stopWatching = watch()
    navigate({ name: 'send' })
    await stored()
    resetTo({ name: 'home' })
    navigate({ name: 'wallets' })
    navigate({ name: 'welcome' })
    navigate({ name: 'show-mnemonic' })

    expect(await stored()).toBeUndefined()
  })
})
