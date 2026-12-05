import { afterEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { sessionKeys } from '../src/shared/storage-keys'
import { watchLock } from '../src/ui/session/lock'
import { screenStack } from '../src/ui/stores/navigation'
import { resetToStart } from '../src/ui/stores/start-screen'
import { surface } from '../src/ui/stores/surface'
import { clearDraft, startDraft, walletDraft } from '../src/ui/stores/wallet-draft'

afterEach(() => {
  fakeBrowser.reset()
  surface.value = 'popup'
  clearDraft()
})

describe('the start screen', () => {
  it('is Home in the popup', () => {
    resetToStart()

    expect(screenStack.value).toEqual([{ name: 'home' }])
    expect(walletDraft.value).toBeNull()
  })

  it('is Connect a Ledger, with a fresh draft, in the Ledger tab', () => {
    surface.value = 'tab'
    resetToStart()

    expect(screenStack.value).toEqual([{ name: 'connect-ledger' }])
    expect(walletDraft.value?.source).toBe('ledger')
  })

  it('wipes prior draft secrets on lock while keeping the fresh Ledger draft in the Ledger tab', async () => {
    await fakeBrowser.storage.session.set({ [sessionKeys.dataKey]: 'secret' })
    surface.value = 'tab'
    startDraft('import-mnemonic', { mnemonic: 'abandon abandon abandon' })
    const stop = watchLock()

    try {
      await fakeBrowser.storage.session.remove(sessionKeys.dataKey)

      expect(screenStack.value).toEqual([{ name: 'connect-ledger' }])
      expect(walletDraft.value?.source).toBe('ledger')
      expect(walletDraft.value?.mnemonic).toBe('')
    } finally {
      stop()
    }
  })
})
